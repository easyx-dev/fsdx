/**
 * 报表引擎：数据集（跨表单 join）→ 组件（聚合）→ 仪表盘 → 快照
 *
 * 边界（与方案一致）：
 * - 数据集的跨表 join **只允许引用自定义表单**（reference.source = "form"）——目标记录就是
 *   form_instance 行，refId 即实例 id，天然可 join；user/dept/org 只能作为维度标签，不参与 join。
 * - **数据权限必须下沉到每个 join 上的实例**，否则报表会成为越权入口。
 * - 聚合在应用层完成（数据集取扁平行，组件在内存里分组聚合），因此大数据量下应读快照。
 */

import type {
	Aggregation,
	DataScopeCondition,
	JsonValue,
	QueryGroupBy,
	QueryMeasure,
} from "@fsdx/form-engine/schema";
import { formQuerySchema } from "@fsdx/form-engine/schema";
import type { SQL } from "drizzle-orm";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "#/db/index";
import {
	type DashboardWidgetRef,
	formDefinition,
	formInstance,
	type ReportDatasetField,
	type ReportDatasetJoin,
	type ReportSnapshotPayload,
	reportDashboard,
	reportDataset,
	reportSnapshot,
	reportWidget,
} from "#/db/schema";
import { logger } from "#/shared-services/logger";
import {
	dataScopeToSql,
	type ScopedInstanceTable,
} from "../form-engine/form-query.server";

/** 数据集记录 */
export type ReportDatasetRecord = typeof reportDataset.$inferSelect;
/** 组件记录 */
export type ReportWidgetRecord = typeof reportWidget.$inferSelect;
/** 仪表盘记录 */
export type ReportDashboardRecord = typeof reportDashboard.$inferSelect;

/** 数据集列表 */
export async function listReportDatasets(): Promise<ReportDatasetRecord[]> {
	return db
		.select()
		.from(reportDataset)
		.where(isNull(reportDataset.deletedAt))
		.orderBy(desc(reportDataset.createdAt));
}

/** 按编码取数据集 */
export async function getReportDatasetByCode(
	code: string,
): Promise<ReportDatasetRecord | null> {
	const [row] = await db
		.select()
		.from(reportDataset)
		.where(and(eq(reportDataset.code, code), isNull(reportDataset.deletedAt)))
		.limit(1);
	return row ?? null;
}

/** 新建/更新数据集 */
export async function saveReportDataset(input: {
	id?: string;
	code: string;
	name: string;
	description?: string;
	primaryFormCode: string;
	joins?: ReportDatasetJoin[];
	fields: ReportDatasetField[];
	filters?: string;
}): Promise<ReportDatasetRecord> {
	// join 只允许表单源：写入前校验，避免产出无法执行的报表
	for (const join of input.joins ?? []) {
		const [target] = await db
			.select({ id: formDefinition.id })
			.from(formDefinition)
			.where(
				and(
					eq(formDefinition.code, join.formCode),
					isNull(formDefinition.deletedAt),
				),
			)
			.limit(1);
		if (!target) throw new Error(`关联表单「${join.formCode}」不存在`);
	}

	if (input.id) {
		const [updated] = await db
			.update(reportDataset)
			.set({
				name: input.name,
				description: input.description,
				primaryFormCode: input.primaryFormCode,
				joins: input.joins ?? [],
				fields: input.fields,
				filters: input.filters,
				updatedAt: new Date(),
			})
			.where(eq(reportDataset.id, input.id))
			.returning();
		if (!updated) throw new Error("数据集不存在");
		return updated;
	}

	const [created] = await db
		.insert(reportDataset)
		.values({
			code: input.code,
			name: input.name,
			description: input.description,
			primaryFormCode: input.primaryFormCode,
			joins: input.joins ?? [],
			fields: input.fields,
			filters: input.filters,
		})
		.returning();
	return created;
}

/** 软删除数据集（连同其组件与快照） */
export async function deleteReportDataset(id: string): Promise<void> {
	await db
		.update(reportDataset)
		.set({ deletedAt: new Date() })
		.where(eq(reportDataset.id, id));
}

/** 组件列表 */
export async function listReportWidgets(datasetId: string) {
	return db
		.select()
		.from(reportWidget)
		.where(
			and(
				eq(reportWidget.datasetId, datasetId),
				isNull(reportWidget.deletedAt),
			),
		)
		.orderBy(desc(reportWidget.createdAt));
}

/** 新建/更新组件 */
export async function saveReportWidget(input: {
	id?: string;
	datasetId: string;
	name: string;
	type: ReportWidgetRecord["type"];
	config: Record<string, JsonValue>;
}): Promise<ReportWidgetRecord> {
	if (input.id) {
		const [updated] = await db
			.update(reportWidget)
			.set({
				name: input.name,
				type: input.type,
				config: input.config,
				updatedAt: new Date(),
			})
			.where(eq(reportWidget.id, input.id))
			.returning();
		if (!updated) throw new Error("组件不存在");
		return updated;
	}
	const [created] = await db
		.insert(reportWidget)
		.values({
			datasetId: input.datasetId,
			name: input.name,
			type: input.type,
			config: input.config,
		})
		.returning();
	return created;
}

/** 软删除组件 */
export async function deleteReportWidget(id: string): Promise<void> {
	await db
		.update(reportWidget)
		.set({ deletedAt: new Date() })
		.where(eq(reportWidget.id, id));
}

/** 仪表盘列表 */
export async function listReportDashboards() {
	return db
		.select()
		.from(reportDashboard)
		.where(isNull(reportDashboard.deletedAt))
		.orderBy(desc(reportDashboard.createdAt));
}

/** 新建/更新仪表盘 */
export async function saveReportDashboard(input: {
	id?: string;
	code: string;
	name: string;
	widgets: DashboardWidgetRef[];
	layout?: Record<string, JsonValue>;
	visibleRoleIds?: string[];
	isDefault?: boolean;
}): Promise<ReportDashboardRecord> {
	if (input.id) {
		const [updated] = await db
			.update(reportDashboard)
			.set({
				name: input.name,
				widgets: input.widgets,
				layout: input.layout,
				visibleRoleIds: input.visibleRoleIds,
				isDefault: input.isDefault ?? false,
				updatedAt: new Date(),
			})
			.where(eq(reportDashboard.id, input.id))
			.returning();
		if (!updated) throw new Error("仪表盘不存在");
		return updated;
	}
	const [created] = await db
		.insert(reportDashboard)
		.values({
			code: input.code,
			name: input.name,
			widgets: input.widgets,
			layout: input.layout,
			visibleRoleIds: input.visibleRoleIds,
			isDefault: input.isDefault ?? false,
		})
		.returning();
	return created;
}

/** 软删除仪表盘 */
export async function deleteReportDashboard(id: string): Promise<void> {
	await db
		.update(reportDashboard)
		.set({ deletedAt: new Date() })
		.where(eq(reportDashboard.id, id));
}

/** 数据权限解析器：表单编码 → 条件 */
export type DatasetScopeResolver = (
	formCode: string,
) => Promise<DataScopeCondition>;

/**
 * 执行数据集查询，返回扁平行
 *
 * 每个 join 上都叠加其目标表单的数据权限条件；条件不满足的行会被过滤掉
 * （left join 因此退化为 inner join，这是有意的——报表不应展示无权查看的数据）。
 */
export async function runDatasetRows(args: {
	dataset: ReportDatasetRecord;
	scopeResolver: DatasetScopeResolver;
	limit?: number;
}): Promise<Array<Record<string, JsonValue>>> {
	const { dataset } = args;
	// 数据集只允许读「主表单 + 关联表单」的记录：先前按状态取全表会把其它表单的行也投影进来
	const definitionIdOf = async (code: string) => {
		const [row] = await db
			.select({ id: formDefinition.id })
			.from(formDefinition)
			.where(
				and(eq(formDefinition.code, code), isNull(formDefinition.deletedAt)),
			)
			.limit(1);
		return row?.id ?? null;
	};
	const primaryDefinitionId = await definitionIdOf(dataset.primaryFormCode);
	if (!primaryDefinitionId) return [];
	const primary = alias(formInstance, "p");
	const joinAliases = (dataset.joins ?? []).map((_join, index) =>
		alias(formInstance, `j${index}`),
	);

	// 字段投影：别名缺省为 `${formCode?}:${key}` 拍平为下划线
	const selectObject: Record<string, SQL> = {};
	const tableByCode = new Map<string, ScopedInstanceTable>([
		[dataset.primaryFormCode, primary],
	]);
	(dataset.joins ?? []).forEach((join, index) => {
		tableByCode.set(join.formCode, joinAliases[index]);
	});
	for (const field of dataset.fields) {
		const table =
			tableByCode.get(field.formCode ?? dataset.primaryFormCode) ?? primary;
		const aliasName =
			field.alias ??
			(field.formCode ? `${field.formCode}_${field.key}` : field.key);
		selectObject[aliasName] = sql`${table.data}->>${field.key}`;
	}
	// 主表单标识与时间始终带上，便于定位与趋势分析
	selectObject.__id = sql`${primary.id}`;
	selectObject.__createdAt = sql`${primary.createdAt}`;

	const conditions: SQL[] = [
		isNull(primary.deletedAt),
		inArray(primary.status, ["submitted", "approved"]),
		eq(primary.definitionId, primaryDefinitionId),
	];
	conditions.push(
		dataScopeToSql(await args.scopeResolver(dataset.primaryFormCode), primary),
	);

	let builder = db.select(selectObject).from(primary);
	(dataset.joins ?? []).forEach((join, index) => {
		const target = joinAliases[index];
		// 关联条件：本表单引用字段的 refId = 目标实例 id
		builder = builder.leftJoin(
			target,
			sql`${primary.data}->>${join.field} = ${target.id}::text`,
		) as typeof builder;
	});
	for (const [index, join] of (dataset.joins ?? []).entries()) {
		const joinDefinitionId = await definitionIdOf(join.formCode);
		if (!joinDefinitionId) return [];
		conditions.push(
			inArray(joinAliases[index].status, ["submitted", "approved"]),
		);
		conditions.push(eq(joinAliases[index].definitionId, joinDefinitionId));
		conditions.push(
			dataScopeToSql(
				await args.scopeResolver(join.formCode),
				joinAliases[index],
			),
		);
	}

	const rows = (await builder
		.where(and(...conditions))
		.limit(args.limit ?? 5000)) as Array<Record<string, JsonValue>>;
	return rows;
}

/** 组件配置中的查询部分 */
export interface WidgetQueryConfig {
	groupBy?: readonly QueryGroupBy[];
	measures?: readonly QueryMeasure[];
}

/** 解析组件 config 的查询口径：config 是 jsonb，读前必须过 schema，不盲转类型 */
export function parseWidgetQueryConfig(
	config: Record<string, JsonValue> | null | undefined,
): WidgetQueryConfig {
	const parsed = formQuerySchema.safeParse(config ?? {});
	if (!parsed.success) return {};
	return { groupBy: parsed.data.groupBy, measures: parsed.data.measures };
}

/**
 * 应用层聚合：按维度分组、按指标计算
 * 相比 SQL 聚合的好处是能直接复用同一份扁平行结果（数据集只查一次），
 * 代价是大数据量下内存与耗时上升——因此默认读快照。
 */
export function aggregateRows(
	rows: ReadonlyArray<Record<string, JsonValue>>,
	config: WidgetQueryConfig,
): ReportSnapshotPayload {
	const dimensions = config.groupBy ?? [];
	const measures = config.measures?.length
		? config.measures
		: [{ field: "__id", agg: "count" as Aggregation }];

	const groups = new Map<string, Record<string, JsonValue>[]>();
	if (dimensions.length === 0) {
		groups.set("__all", [...rows]);
	} else {
		for (const row of rows) {
			const key = dimensions
				.map((dimension) =>
					granularityKey(row[dimension.field], dimension.granularity),
				)
				.join("\u0001");
			const bucket = groups.get(key) ?? [];
			bucket.push(row);
			groups.set(key, bucket);
		}
	}

	const outRows = [...groups.entries()].map(([key, bucket]) => {
		const record: Record<string, JsonValue> = {};
		const parts = key === "__all" ? [] : key.split("\u0001");
		dimensions.forEach((dimension, index) => {
			record[dimension.field] = parts[index] ?? null;
		});
		for (const measure of measures) {
			const aliasName = measure.alias ?? `${measure.field}_${measure.agg}`;
			record[aliasName] = computeMeasure(bucket, measure);
		}
		return record;
	});

	return {
		columns: [
			...dimensions.map((dimension) => ({
				key: dimension.field,
				kind: "dimension" as const,
			})),
			...measures.map((measure) => ({
				key: measure.alias ?? `${measure.field}_${measure.agg}`,
				kind: "measure" as const,
			})),
		],
		rows: outRows,
		generatedAt: new Date().toISOString(),
	};
}

/** 时间粒度键：与 SQL 侧口径保持一致（截取 ISO 字符串） */
function granularityKey(value: unknown, granularity?: string): string {
	if (value === null || value === undefined) return "";
	const text = String(value);
	switch (granularity) {
		case "year":
			return text.slice(0, 4);
		case "month":
			return text.slice(0, 7);
		case "day":
			return text.slice(0, 10);
		default:
			return text;
	}
}

/** 计算单个指标 */
function computeMeasure(
	rows: ReadonlyArray<Record<string, JsonValue>>,
	measure: QueryMeasure,
): number | null {
	if (measure.agg === "count") return rows.length;
	const values = rows
		.map((row) => Number(row[measure.field]))
		.filter((value) => !Number.isNaN(value));
	if (values.length === 0) return null;
	switch (measure.agg) {
		case "sum":
			return values.reduce((sum, value) => sum + value, 0);
		case "avg":
			return values.reduce((sum, value) => sum + value, 0) / values.length;
		case "min":
			return Math.min(...values);
		case "max":
			return Math.max(...values);
		default:
			return null;
	}
}

/**
 * 物化快照：定时任务按**单个组件**调用
 *
 * 聚合口径来自组件 config，故快照键为 `dataset + period + widget`；
 * 同一数据集的两个组件各存一份，读取时直接命中自己的口径。
 */
export async function materializeSnapshot(args: {
	dataset: ReportDatasetRecord;
	widget: ReportWidgetRecord;
	periodKey: string;
	scopeResolver: DatasetScopeResolver;
}): Promise<number> {
	const rows = await runDatasetRows({
		dataset: args.dataset,
		scopeResolver: args.scopeResolver,
	});
	const payload = aggregateRows(
		rows,
		parseWidgetQueryConfig(args.widget.config),
	);

	await db
		.insert(reportSnapshot)
		.values({
			datasetId: args.dataset.id,
			widgetId: args.widget.id,
			periodKey: args.periodKey,
			payload,
		})
		.onConflictDoUpdate({
			target: [
				reportSnapshot.datasetId,
				reportSnapshot.periodKey,
				reportSnapshot.widgetId,
			],
			set: { payload, updatedAt: new Date() },
		});

	return payload.rows.length;
}

/** 读取快照（无则返回 null，由调用方回退实时查询） */
export async function readSnapshot(
	datasetId: string,
	periodKey: string,
	widgetId: string,
): Promise<ReportSnapshotPayload | null> {
	const [row] = await db
		.select({ payload: reportSnapshot.payload })
		.from(reportSnapshot)
		.where(
			and(
				eq(reportSnapshot.datasetId, datasetId),
				eq(reportSnapshot.periodKey, periodKey),
				eq(reportSnapshot.widgetId, widgetId),
			),
		)
		.limit(1);
	return row?.payload ?? null;
}

/** 组件运行时查询：按组件配置聚合（快照优先，缺失则实时） */
export async function runWidgetQuery(args: {
	dataset: ReportDatasetRecord;
	widget: ReportWidgetRecord;
	scopeResolver: DatasetScopeResolver;
	periodKey?: string;
	preferSnapshot?: boolean;
}): Promise<ReportSnapshotPayload> {
	const config = parseWidgetQueryConfig(args.widget.config);

	if (args.preferSnapshot !== false && args.periodKey) {
		const snapshot = await readSnapshot(
			args.dataset.id,
			args.periodKey,
			args.widget.id,
		);
		if (snapshot) return snapshot;
	}

	const rows = await runDatasetRows({
		dataset: args.dataset,
		scopeResolver: args.scopeResolver,
	});
	return aggregateRows(rows, config);
}

/** 仪表盘组件运行结果 */
export interface DashboardWidgetResult {
	widgetId: string;
	name: string;
	type: ReportWidgetRecord["type"];
	datasetCode: string;
	/** 组件在仪表盘上的栅格跨度（1–24） */
	span: number;
	payload: ReportSnapshotPayload;
}

/**
 * 运行整个仪表盘：逐个组件解析数据集并出数
 *
 * 快照/实时切换由 preferSnapshot 控制：快照模式读 report_snapshot（默认，避免大表实时 join），
 * 缺失快照时回退实时查询，保证新配置的组件也能立刻看到数据。
 */
export async function runDashboard(args: {
	dashboard: ReportDashboardRecord;
	scopeResolver: DatasetScopeResolver;
	periodKey?: string;
	preferSnapshot?: boolean;
}): Promise<DashboardWidgetResult[]> {
	const results: DashboardWidgetResult[] = [];

	for (const ref of args.dashboard.widgets ?? []) {
		const [widget] = await db
			.select()
			.from(reportWidget)
			.where(
				and(eq(reportWidget.id, ref.widgetId), isNull(reportWidget.deletedAt)),
			)
			.limit(1);
		if (!widget) continue;

		const [dataset] = await db
			.select()
			.from(reportDataset)
			.where(
				and(
					eq(reportDataset.id, widget.datasetId),
					isNull(reportDataset.deletedAt),
				),
			)
			.limit(1);
		if (!dataset) continue;

		try {
			const payload = await runWidgetQuery({
				dataset,
				widget,
				scopeResolver: args.scopeResolver,
				periodKey: args.periodKey,
				preferSnapshot: args.preferSnapshot,
			});
			results.push({
				widgetId: widget.id,
				name: widget.name,
				type: widget.type,
				datasetCode: dataset.code,
				span: Math.max(1, Math.min(24, ref.span ?? 12)),
				payload,
			});
		} catch (error) {
			// 单组件失败不拖垮整个仪表盘，但必须留痕：否则前端只表现为「少一张卡片」
			logger.warn(
				{ err: error, widgetId: widget.id, widget: widget.name },
				"报表组件查询失败",
			);
		}
	}

	return results;
}

/** 按编码取仪表盘 */
export async function getReportDashboardByCode(
	code: string,
): Promise<ReportDashboardRecord | null> {
	const [row] = await db
		.select()
		.from(reportDashboard)
		.where(
			and(eq(reportDashboard.code, code), isNull(reportDashboard.deletedAt)),
		)
		.limit(1);
	return row ?? null;
}
