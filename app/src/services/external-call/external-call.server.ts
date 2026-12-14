/**
 * 外部调用的管理面服务：列表 / 详情 / 链路 / 统计 / 档案 CRUD / 重试编排
 *
 * 采集与重试引擎在 shared-services（服务端无关逻辑），这里只负责「管理端要什么」：
 * 筛选分页、不可重试原因、审计落库、档案维护。
 */
import { and, desc, eq, gte, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	externalCall,
	externalCallAttempt,
	externalTarget,
	externalTrace,
} from "#/db/schema";
import {
	invalidateExternalTargetPolicy,
	precheckRetry,
	retryExternalCall,
	retryTraceFailures,
} from "#/shared-services/external-observability";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import {
	buildSortClause,
	executePaginatedQuery,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import type { ExternalErrorKind } from "#/types/external-call";
import { RejectionError } from "#/utils/error-utils";
import type {
	ExternalCallListParams,
	ExternalTargetUpsertInput,
	ExternalTraceListParams,
} from "./external-call.schemas";

/** 调用记录行 */
export type ExternalCallRecord = typeof externalCall.$inferSelect;
/** 尝试记录行 */
export type ExternalAttemptRecord = typeof externalCallAttempt.$inferSelect;
/** 链路行 */
export type ExternalTraceRecord = typeof externalTrace.$inferSelect;
/** 档案行 */
export type ExternalTargetRecord = typeof externalTarget.$inferSelect;

/** 时间范围条件：两个端点都可缺省 */
function timeRange(
	column: typeof externalCall.createdAt | typeof externalTrace.createdAt,
	startTime?: string,
	endTime?: string,
) {
	const start = startTime ? new Date(startTime) : undefined;
	const end = endTime ? new Date(endTime) : undefined;
	return and(
		start && !Number.isNaN(start.getTime()) ? gte(column, start) : undefined,
		end && !Number.isNaN(end.getTime()) ? lte(column, end) : undefined,
	);
}

/** 调用列表：按状态 / 系统 / 来源 / 归因 / 关键词 / 链路 / 时间筛选 */
export async function listExternalCalls(
	params: ExternalCallListParams,
): Promise<{
	records: ExternalCallRecord[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const where = and(
		params.status ? eq(externalCall.status, params.status) : undefined,
		params.system ? eq(externalCall.system, params.system) : undefined,
		params.errorKind ? eq(externalCall.errorKind, params.errorKind) : undefined,
		params.traceId ? eq(externalCall.traceId, params.traceId) : undefined,
		// 来源在链路上，需经子查询关联
		params.source
			? sql`${externalCall.traceId} in (select id from external_trace where source = ${params.source})`
			: undefined,
		keyword
			? or(
					sql`${externalCall.url} ilike ${`%${keyword}%`}`,
					sql`${externalCall.lastError} ilike ${`%${keyword}%`}`,
					sql`${externalCall.operation} ilike ${`%${keyword}%`}`,
				)
			: undefined,
		timeRange(externalCall.createdAt, params.startTime, params.endTime),
	);

	return executePaginatedQuery(
		db
			.select()
			.from(externalCall)
			.where(where)
			.orderBy(
				buildSortClause(
					{ createdAt: externalCall.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(pageSize)
			.offset(paginationOffset(page, pageSize)),
		db.$count(db.select().from(externalCall).where(where)),
		page,
		pageSize,
	);
}

/** 调用详情：调用行 + 全部尝试 + 所属链路 */
export async function getExternalCallDetail(id: string): Promise<{
	call: ExternalCallRecord;
	attempts: ExternalAttemptRecord[];
	trace: ExternalTraceRecord | undefined;
	/** 不可重试时的原因（供按钮置灰文案） */
	retryBlockedReason?: string;
}> {
	const [call] = await db
		.select()
		.from(externalCall)
		.where(eq(externalCall.id, id))
		.limit(1);
	if (!call) throw new RejectionError("调用记录不存在");
	const attempts = await db
		.select()
		.from(externalCallAttempt)
		.where(eq(externalCallAttempt.callId, id))
		.orderBy(externalCallAttempt.attemptNo);
	const trace = call.traceId
		? (
				await db
					.select()
					.from(externalTrace)
					.where(eq(externalTrace.id, call.traceId))
					.limit(1)
			)[0]
		: undefined;
	const precheck = precheckRetry(call);
	return {
		call,
		attempts,
		trace,
		retryBlockedReason: precheck.ok ? undefined : precheck.reason,
	};
}

/** 顶部统计卡：24h 调用量 / 成功率 / P95 / 待重试 / 死信 */
export interface ExternalCallStats {
	total: number;
	success: number;
	successRate: number;
	p95DurationMs: number;
	pendingRetry: number;
	dead: number;
}

/** 取 24h 统计（管理端列表页顶部） */
export async function getExternalCallStats(): Promise<ExternalCallStats> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const [total, success, p95Row, pendingRetry, dead] = await Promise.all([
		db.$count(
			db.select().from(externalCall).where(gte(externalCall.createdAt, since)),
		),
		db.$count(
			db
				.select()
				.from(externalCall)
				.where(
					and(
						eq(externalCall.status, "success"),
						gte(externalCall.createdAt, since),
					),
				),
		),
		db
			.select({
				p95: sql<number>`coalesce(percentile_cont(0.95) within group (order by ${externalCall.durationMs}), 0)::int`,
			})
			.from(externalCall)
			.where(
				and(
					eq(externalCall.status, "success"),
					gte(externalCall.createdAt, since),
				),
			),
		db.$count(
			db.select().from(externalCall).where(eq(externalCall.status, "failed")),
		),
		db.$count(
			db.select().from(externalCall).where(eq(externalCall.status, "dead")),
		),
	]);

	return {
		total,
		success,
		successRate: total > 0 ? Math.round((success / total) * 1000) / 10 : 0,
		p95DurationMs: p95Row[0]?.p95 ?? 0,
		pendingRetry,
		dead,
	};
}

/** 筛选下拉的候选项（来源 / 系统 / 归因取自实际数据，避免硬编码漂移） */
export async function getExternalCallFilterOptions(): Promise<{
	systems: string[];
	sources: string[];
	errorKinds: ExternalErrorKind[];
}> {
	const [systemRows, sourceRows, kindRows] = await Promise.all([
		db.selectDistinct({ value: externalCall.system }).from(externalCall),
		db.selectDistinct({ value: externalTrace.source }).from(externalTrace),
		db
			.selectDistinct({ value: externalCall.errorKind })
			.from(externalCall)
			.where(sql`${externalCall.errorKind} is not null`),
	]);
	return {
		systems: systemRows.map((row) => row.value).sort(),
		sources: sourceRows.map((row) => row.value).sort(),
		errorKinds: kindRows
			.map((row) => row.value)
			.filter((value): value is ExternalErrorKind => Boolean(value)),
	};
}

/** 链路列表：按来源 / 状态 / 关键词 / 时间筛选 */
export async function listExternalTraces(
	params: ExternalTraceListParams,
): Promise<{
	records: ExternalTraceRecord[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const where = and(
		params.source ? eq(externalTrace.source, params.source) : undefined,
		params.status ? eq(externalTrace.status, params.status) : undefined,
		keyword
			? or(
					sql`${externalTrace.sourceRef} ilike ${`%${keyword}%`}`,
					sql`${externalTrace.name} ilike ${`%${keyword}%`}`,
				)
			: undefined,
		timeRange(externalTrace.createdAt, params.startTime, params.endTime),
	);

	return executePaginatedQuery(
		db
			.select()
			.from(externalTrace)
			.where(where)
			.orderBy(
				buildSortClause(
					{ createdAt: externalTrace.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(pageSize)
			.offset(paginationOffset(page, pageSize)),
		db.$count(db.select().from(externalTrace).where(where)),
		page,
		pageSize,
	);
}

/** 链路详情：链路 + 按步序排列的调用（瀑布图数据源） */
export async function getExternalTraceDetail(traceId: string): Promise<{
	trace: ExternalTraceRecord;
	calls: ExternalCallRecord[];
}> {
	const [trace] = await db
		.select()
		.from(externalTrace)
		.where(eq(externalTrace.id, traceId))
		.limit(1);
	if (!trace) throw new RejectionError("调用链不存在");
	const calls = await db
		.select()
		.from(externalCall)
		.where(eq(externalCall.traceId, traceId))
		.orderBy(externalCall.stepIndex, externalCall.createdAt);
	return { trace, calls };
}

/** 手动重试单条调用（含审计与可解释拒绝） */
export async function retryCallByAdmin(
	id: string,
	options: {
		force?: boolean;
		operator: { id: string; username: string };
	},
): Promise<{ status: string }> {
	const [call] = await db
		.select()
		.from(externalCall)
		.where(eq(externalCall.id, id))
		.limit(1);
	if (!call) throw new RejectionError("调用记录不存在");
	const precheck = precheckRetry(call, { force: options.force });
	if (!precheck.ok) throw new RejectionError(precheck.reason);

	const result = await retryExternalCall(id, {
		trigger: "manual",
		operator: { id: options.operator.id, name: options.operator.username },
		force: options.force,
	});
	if (!result.executed) {
		throw new RejectionError("该调用已被处理或尚未到重试时间");
	}
	logCrud(
		options.operator,
		"external-call",
		"retry",
		{ id: call.id, name: `${call.system}/${call.operation}` },
		{ targetType: "external_call", detail: { status: result.status } },
	);
	return { status: result.status ?? "unknown" };
}

/** 链路级重试：重试该链上所有失败步骤 */
export async function retryTraceByAdmin(
	traceId: string,
	operator: { id: string; username: string },
): Promise<{ attempted: number; succeeded: number }> {
	const result = await retryTraceFailures(traceId, {
		operator: { id: operator.id, name: operator.username },
	});
	logCrud(
		operator,
		"external-call",
		"retry-trace",
		{ id: traceId },
		{ targetType: "external_trace", detail: result },
	);
	return result;
}

/** 档案列表（按系统标识升序） */
export async function listExternalTargets(): Promise<ExternalTargetRecord[]> {
	return db
		.select()
		.from(externalTarget)
		.where(isNull(externalTarget.deletedAt))
		.orderBy(externalTarget.code);
}

/** 各外部系统 24h 成功率（档案列表展示） */
export async function getTargetSuccessRates(): Promise<
	Map<string, number | null>
> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const rows = await db
		.select({
			system: externalCall.system,
			total: sql<number>`count(*)::int`,
			success: sql<number>`count(*) filter (where ${externalCall.status} = 'success')::int`,
		})
		.from(externalCall)
		.where(gte(externalCall.createdAt, since))
		.groupBy(externalCall.system);
	const map = new Map<string, number | null>();
	for (const row of rows) {
		map.set(
			row.system,
			row.total > 0 ? Math.round((row.success / row.total) * 1000) / 10 : null,
		);
	}
	return map;
}

/** 保存档案（新建 / 编辑），成功后失效策略缓存 */
export async function saveExternalTarget(
	input: ExternalTargetUpsertInput,
	operator: { id: string; username: string },
): Promise<ExternalTargetRecord> {
	const values = {
		code: input.code,
		name: input.name,
		kind: input.kind,
		baseUrl: input.baseUrl ?? null,
		timeoutMs: input.timeoutMs,
		maxAttempts: input.maxAttempts,
		capture: input.capture,
		alertOnFailure: input.alertOnFailure,
		silenceWindowSeconds: input.silenceWindowSeconds,
		injectTraceparent: input.injectTraceparent,
		injectIdempotencyKey: input.injectIdempotencyKey,
		enabled: input.enabled,
		description: input.description ?? null,
		retryPolicy: {
			retryableKinds: input.retryableKinds,
			baseSeconds: input.baseSeconds,
			maxSeconds: input.maxSeconds,
		},
	};

	if (input.id) {
		const [updated] = await db
			.update(externalTarget)
			.set({ ...values, updatedAt: new Date() })
			.where(
				and(eq(externalTarget.id, input.id), isNull(externalTarget.deletedAt)),
			)
			.returning();
		if (!updated) throw new RejectionError("外部系统不存在或已删除");
		await invalidateExternalTargetPolicy(updated.code);
		logCrud(
			operator,
			"external-call",
			"update-target",
			{ id: updated.id, name: updated.code },
			{ targetType: "external_target" },
		);
		return updated;
	}

	// 新建：code 仅未删除行唯一，冲突给出人话而非数据库报错
	const [existing] = await db
		.select({ id: externalTarget.id })
		.from(externalTarget)
		.where(
			and(
				eq(externalTarget.code, input.code),
				isNull(externalTarget.deletedAt),
			),
		)
		.limit(1);
	if (existing) throw new RejectionError(`系统标识 ${input.code} 已存在`);

	const [created] = await db
		.insert(externalTarget)
		.values({ ...values, isSystem: false })
		.returning();
	await invalidateExternalTargetPolicy(created.code);
	logCrud(
		operator,
		"external-call",
		"create-target",
		{ id: created.id, name: created.code },
		{ targetType: "external_target" },
	);
	return created;
}

/** 删除档案（软删；预置档案不可删） */
export async function deleteExternalTarget(
	id: string,
	operator: { id: string; username: string },
): Promise<void> {
	const [row] = await db
		.select()
		.from(externalTarget)
		.where(and(eq(externalTarget.id, id), isNull(externalTarget.deletedAt)))
		.limit(1);
	if (!row) throw new RejectionError("外部系统不存在或已删除");
	if (row.isSystem)
		throw new RejectionError("预置外部系统不可删除，可将其停用");
	await db
		.update(externalTarget)
		.set({ deletedAt: new Date(), enabled: false, updatedAt: new Date() })
		.where(eq(externalTarget.id, id));
	await invalidateExternalTargetPolicy(row.code);
	logCrud(
		operator,
		"external-call",
		"delete-target",
		{ id: row.id, name: row.code },
		{ targetType: "external_target" },
	);
}

/** 最近 N 条待重试记录（详情页提示用） */
export async function listPendingRetryCalls(
	limit = 5,
): Promise<ExternalCallRecord[]> {
	return db
		.select()
		.from(externalCall)
		.where(eq(externalCall.status, "failed"))
		.orderBy(desc(externalCall.createdAt))
		.limit(limit);
}

/** 导出上限：超过则提示缩小范围，避免一次拉爆内存 */
const EXPORT_LIMIT = 10_000;

/**
 * CSV 单元格转义：逗号 / 引号 / 换行需要包裹
 *
 * 另外要压掉公式前缀：错误文案与 URL 来自上游系统，可能是 `=HYPERLINK(...)`，
 * 管理端用 Excel / LibreOffice 打开就会被求值（CSV 公式注入）
 */
function csvCell(value: unknown): string {
	if (value === null || value === undefined) return "";
	let text = String(value);
	if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
	if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
	return text;
}

/**
 * 导出调用记录为 CSV（按当前筛选条件，最多 EXPORT_LIMIT 行）
 * 时间列统一输出 ISO 字符串，便于在表格软件里排序与二次处理
 */
export async function exportExternalCallsCsv(
	params: ExternalCallListParams,
): Promise<{ csv: string; truncated: boolean }> {
	const result = await listExternalCalls({ ...params, page: 1, pageSize: 100 });
	const total = result.total;
	const rows =
		total <= 100
			? result.records
			: (
					await listExternalCalls({
						...params,
						page: 1,
						pageSize: Math.min(EXPORT_LIMIT, total),
					})
				).records;
	const header = [
		"调用时间",
		"状态",
		"外部系统",
		"操作码",
		"形态",
		"HTTP 状态",
		"耗时(ms)",
		"尝试次数",
		"错误归因",
		"错误信息",
		"请求",
		"链路ID",
		"请求ID",
		"操作者",
	];
	const lines = [header.join(",")];
	for (const row of rows) {
		lines.push(
			[
				row.createdAt?.toISOString(),
				row.status,
				row.system,
				row.operation,
				row.kind,
				row.httpStatus,
				row.durationMs,
				row.attemptCount,
				row.errorKind,
				row.lastError,
				`${row.method ?? ""} ${row.url ?? ""}`.trim(),
				row.traceId,
				row.requestId,
				row.operatorName,
			]
				.map(csvCell)
				.join(","),
		);
	}
	return { csv: lines.join("\r\n"), truncated: total > EXPORT_LIMIT };
}
