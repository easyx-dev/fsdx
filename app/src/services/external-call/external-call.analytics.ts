/**
 * 外部调用分析：KPI、趋势、维度排行与延迟分位数
 *
 * 与明细查询（external-call.server）分离：分析页只做只读聚合，
 * 时间桶按管理端时区切分，跨度由服务层钳制（与其它分析页一致）。
 */
import { and, eq, gte, lte, type SQL, sql } from "drizzle-orm";
import { db } from "#/db/index";
import { externalCall, externalCallAttempt } from "#/db/schema";
import type { ExternalCallAnalyticsParams } from "./external-call.schemas";

/** 分析时区：与调度任务保持一致 */
const ANALYTICS_TIME_ZONE = "Asia/Shanghai";

/** 最大跨度（天）：超过则按上限截断，避免大范围全表聚合拖垮数据库 */
const MAX_SPAN_DAYS = 92;

/** 趋势点 */
export interface ExternalTrendPoint {
	/** 桶标签 */
	date: string;
	/** 维度值（system / operation / errorKind / source） */
	series: string;
	value: number;
}

/** 排行项 */
export interface ExternalRankItem {
	name: string;
	count: number;
	ratio: number;
}

/** 延迟分位（毫秒） */
export interface ExternalLatencyItem {
	system: string;
	p50: number;
	p95: number;
	p99: number;
	samples: number;
}

/** 分析结果 */
export interface ExternalCallAnalyticsResult {
	/** 调用总量 */
	totalCalls: number;
	/** 失败量（failed + dead） */
	failedCalls: number;
	/** 失败率（0-1） */
	failureRate: number;
	/** 成功调用 P95 耗时（毫秒） */
	p95DurationMs: number;
	/** 重试次数（含手动与自动） */
	retryAttempts: number;
	/** 死信数 */
	deadCalls: number;
	timeSeries: ExternalTrendPoint[];
	/** 按 groupBy 维度的排行 */
	groupRanking: ExternalRankItem[];
	/** 错误归因排行 */
	errorRanking: ExternalRankItem[];
	/** 各外部系统的延迟分位 */
	latencyBySystem: ExternalLatencyItem[];
}

/** 时间桶格式：小时/天/周各自可读 */
function bucketFormat(granularity: "hour" | "day" | "week"): string {
	if (granularity === "hour") return "MM-DD HH24:00";
	if (granularity === "week") return 'IYYY-"W"IW';
	return "MM-DD";
}

/** 收敛时间范围：非法值回落最近 7 天，超长跨度截断 */
function resolveRange(params: ExternalCallAnalyticsParams): {
	start: Date;
	end: Date;
} {
	const end = new Date(params.endTime);
	const start = new Date(params.startTime);
	const safeEnd = Number.isNaN(end.getTime()) ? new Date() : end;
	const safeStart = Number.isNaN(start.getTime())
		? new Date(safeEnd.getTime() - 7 * 24 * 60 * 60 * 1000)
		: start;
	const maxSpanMs = MAX_SPAN_DAYS * 24 * 60 * 60 * 1000;
	if (safeEnd.getTime() - safeStart.getTime() > maxSpanMs) {
		return { start: new Date(safeEnd.getTime() - maxSpanMs), end: safeEnd };
	}
	return { start: safeStart, end: safeEnd };
}

/** 维度列映射 */
function groupColumn(groupBy: ExternalCallAnalyticsParams["groupBy"]) {
	if (groupBy === "operation") return externalCall.operation;
	if (groupBy === "errorKind") return externalCall.errorKind;
	return externalCall.system;
}

/** 计算占比 */
function withRatio(
	rows: { name: string; count: number }[],
): ExternalRankItem[] {
	const total = rows.reduce((sum, row) => sum + row.count, 0);
	return rows.map((row) => ({
		name: row.name,
		count: row.count,
		ratio: total > 0 ? row.count / total : 0,
	}));
}

/** KPI 聚合：总量、失败量、死信量与成功调用 P95 */
function queryKpi(scope: SQL | undefined) {
	return db
		.select({
			total: sql<number>`count(*)::int`,
			failed: sql<number>`count(*) filter (where ${externalCall.status} in ('failed','dead'))::int`,
			dead: sql<number>`count(*) filter (where ${externalCall.status} = 'dead')::int`,
			// 有序集聚合不支持 FILTER：用 CASE 把非成功调用置空（percentile_cont 忽略 NULL）
			p95: sql<number>`coalesce(percentile_cont(0.95) within group (order by case when ${externalCall.status} = 'success' then ${externalCall.durationMs} end), 0)::int`,
		})
		.from(externalCall)
		.where(scope);
}

/** 趋势序列：按时间桶 × 维度值聚合 */
function queryTrend(
	params: ExternalCallAnalyticsParams,
	scope: SQL | undefined,
) {
	return (
		db
			.select({
				bucket: sql<string>`to_char(date_trunc(${params.granularity}, ${externalCall.createdAt} at time zone ${ANALYTICS_TIME_ZONE}), ${bucketFormat(params.granularity)})`,
				series: sql<string>`coalesce(${groupColumn(params.groupBy)}::text, 'unknown')`,
				value: sql<number>`count(*)::int`,
			})
			.from(externalCall)
			.where(scope)
			// 按序号分组/排序：同一条 SQL 里 granularity 与 timezone 是不同占位符（$1/$6、$2/$7），
			// 逐字重复表达式会让 PG 判定「不在 GROUP BY 中」，序号写法规避该陷阱
			.groupBy(sql`1`, sql`2`)
			.orderBy(sql`1`)
	);
}

/** 按 groupBy 维度的排行（Top 10） */
function queryGroupRanking(
	params: ExternalCallAnalyticsParams,
	scope: SQL | undefined,
) {
	return db
		.select({
			name: sql<string>`coalesce(${groupColumn(params.groupBy)}::text, 'unknown')`,
			count: sql<number>`count(*)::int`,
		})
		.from(externalCall)
		.where(scope)
		.groupBy(sql`coalesce(${groupColumn(params.groupBy)}::text, 'unknown')`)
		.orderBy(sql`count(*) desc`)
		.limit(10);
}

/** 错误归因排行（Top 10） */
function queryErrorRanking(scope: SQL | undefined) {
	return db
		.select({
			name: sql<string>`coalesce(${externalCall.errorKind}::text, 'unknown')`,
			count: sql<number>`count(*)::int`,
		})
		.from(externalCall)
		.where(and(scope, sql`${externalCall.errorKind} is not null`))
		.groupBy(sql`coalesce(${externalCall.errorKind}::text, 'unknown')`)
		.orderBy(sql`count(*) desc`)
		.limit(10);
}

/** 各外部系统的延迟分位（按调用量 Top 10，仅统计成功调用） */
function queryLatencyBySystem(scope: SQL | undefined) {
	return db
		.select({
			system: externalCall.system,
			p50: sql<number>`coalesce(percentile_cont(0.5) within group (order by ${externalCall.durationMs}), 0)::int`,
			p95: sql<number>`coalesce(percentile_cont(0.95) within group (order by ${externalCall.durationMs}), 0)::int`,
			p99: sql<number>`coalesce(percentile_cont(0.99) within group (order by ${externalCall.durationMs}), 0)::int`,
			samples: sql<number>`count(*)::int`,
		})
		.from(externalCall)
		.where(and(scope, eq(externalCall.status, "success")))
		.groupBy(externalCall.system)
		.orderBy(sql`count(*) desc`)
		.limit(10);
}

/** 重试次数 = 尝试记录里 attempt_no > 1 的条数（0 号是租约回收补写的中断记录） */
function queryRetryAttempts(start: Date, end: Date) {
	return db
		.select({
			count: sql<number>`count(*) filter (where ${externalCallAttempt.attemptNo} > 1)::int`,
		})
		.from(externalCallAttempt)
		.where(
			sql`${externalCallAttempt.callId} in (select id from external_call where ${externalCall.createdAt} >= ${start} and ${externalCall.createdAt} <= ${end})`,
		);
}

/** 汇总分析数据 */
export async function getExternalCallAnalytics(
	params: ExternalCallAnalyticsParams,
): Promise<ExternalCallAnalyticsResult> {
	const { start, end } = resolveRange(params);
	const systemFilter = params.system
		? eq(externalCall.system, params.system)
		: undefined;
	const scope = and(
		gte(externalCall.createdAt, start),
		lte(externalCall.createdAt, end),
		systemFilter,
	);

	const [kpiRows, trendRows, groupRows, errorRows, latencyRows, retryRows] =
		await Promise.all([
			queryKpi(scope),
			queryTrend(params, scope),
			queryGroupRanking(params, scope),
			queryErrorRanking(scope),
			queryLatencyBySystem(scope),
			queryRetryAttempts(start, end),
		]);

	const kpi = kpiRows[0] ?? { total: 0, failed: 0, dead: 0, p95: 0 };
	return {
		totalCalls: kpi.total,
		failedCalls: kpi.failed,
		failureRate: kpi.total > 0 ? kpi.failed / kpi.total : 0,
		p95DurationMs: kpi.p95,
		deadCalls: kpi.dead,
		retryAttempts: retryRows[0]?.count ?? 0,
		timeSeries: trendRows.map((row) => ({
			date: row.bucket,
			series: row.series,
			value: row.value,
		})),
		groupRanking: withRatio(groupRows),
		errorRanking: withRatio(errorRows),
		latencyBySystem: latencyRows,
	};
}

/** 可用维度值（供分析页下拉） */
export async function getExternalCallAnalyticsSystems(): Promise<string[]> {
	const rows = await db
		.selectDistinct({ system: externalCall.system })
		.from(externalCall);
	return rows.map((row) => row.system).sort();
}
