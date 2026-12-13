/**
 * 报表引擎表：数据集 / 组件 / 仪表盘 / 快照
 *
 * 边界：数据集的跨表关联**只允许引用自定义表单**（reference.source = "form"），
 * 因为目标记录就是 form_instance 行，refId 即实例 id，天然可 SQL join。
 * user / dept / org 等其它引用源只能经适配器回填标签作为维度，不参与 join——
 * 这样报表引擎无需破解不透明的 refId 编码，与引用模型的边界保持干净。
 *
 * 性能：跨表 join + jsonb 聚合在大数据量下会慢，故默认读快照表
 * （由定时任务物化），需要最新数据时再走实时模式。
 */

import type { JsonValue } from "@fsdx/form-engine/schema";
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	jsonb,
	pgTable,
	text,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { pk, softDelete, timestamps } from "./columns";

/** 数据集关联：沿本表单的某个引用字段 join 到目标表单 */
export interface ReportDatasetJoin {
	/** 本表单中的引用字段 key（reference.source 必须为 form） */
	field: string;
	/** 目标表单编码 */
	formCode: string;
	/** 需要带出的目标字段（缺省为主键与标题字段） */
	fields?: string[];
}

/** 数据集字段投影 */
export interface ReportDatasetField {
	/** 来源表单编码；缺省为主表单 */
	formCode?: string;
	/** 字段 key */
	key: string;
	/** 输出别名（同名冲突时必填） */
	alias?: string;
}

export const reportDataset = pgTable(
	"report_dataset",
	{
		...pk(),
		code: varchar("code", { length: 64 }).notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		description: text("description"),
		/** 主表单编码 */
		primaryFormCode: varchar("primary_form_code", { length: 64 }).notNull(),
		joins: jsonb("joins").$type<ReportDatasetJoin[]>().default([]).notNull(),
		fields: jsonb("fields").$type<ReportDatasetField[]>().notNull(),
		/** 数据集级固定过滤（表达式文本，作用域为主表单字段） */
		filters: text("filters"),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		uniqueIndex("uq_report_dataset_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);

/** 组件类型 */
export type ReportWidgetType =
	| "metric"
	| "line"
	| "bar"
	| "pie"
	| "table"
	| "pivot";

export const reportWidget = pgTable(
	"report_widget",
	{
		...pk(),
		datasetId: uuid("dataset_id")
			.references(() => reportDataset.id)
			.notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		type: varchar("type", { length: 16 }).$type<ReportWidgetType>().notNull(),
		/** 维度、指标、粒度、过滤等（由 formQuerySchema 校验） */
		config: jsonb("config").$type<Record<string, JsonValue>>().notNull(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [index("idx_report_widget_dataset").on(table.datasetId)],
);

/** 仪表盘上的组件位置 */
export interface DashboardWidgetRef {
	widgetId: string;
	/** 栅格跨度（1–24） */
	span?: number;
}

export const reportDashboard = pgTable(
	"report_dashboard",
	{
		...pk(),
		code: varchar("code", { length: 64 }).notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		widgets: jsonb("widgets").$type<DashboardWidgetRef[]>().notNull(),
		/** 布局与样式配置 */
		layout: jsonb("layout").$type<Record<string, JsonValue>>(),
		/** 可见角色（客户端角色 id）；空表示所有有权限者可见 */
		visibleRoleIds: jsonb("visible_role_ids").$type<string[]>(),
		isDefault: boolean("is_default").default(false).notNull(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		uniqueIndex("uq_report_dashboard_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);

/**
 * 报表快照：定时物化的聚合结果
 *
 * 聚合口径由**组件配置**决定（同一数据集的两个组件可以是「按部门求和」与「总额」），
 * 因此快照必须按组件独立物化，键为 `dataset + period + widget`；读时不再触达明细表。
 */
export interface ReportSnapshotPayload {
	columns: Array<{
		key: string;
		label?: string;
		kind: "dimension" | "measure";
	}>;
	rows: Array<Record<string, JsonValue>>;
	generatedAt: string;
}

export const reportSnapshot = pgTable(
	"report_snapshot",
	{
		...pk(),
		datasetId: uuid("dataset_id")
			.references(() => reportDataset.id)
			.notNull(),
		/** 聚合口径所属组件（软删的组件保留其历史快照，读取方按组件 id 取） */
		widgetId: uuid("widget_id")
			.references(() => reportWidget.id)
			.notNull(),
		/** 数据窗口键：如 "2026-12" / "2026-12-10" / "all" */
		periodKey: varchar("period_key", { length: 32 }).notNull(),
		payload: jsonb("payload").$type<ReportSnapshotPayload>().notNull(),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_report_snapshot").on(
			table.datasetId,
			table.periodKey,
			table.widgetId,
		),
		index("idx_report_snapshot_dataset").on(table.datasetId),
	],
);
