/**
 * 表单配置类表：数据视图、字段级权限、数据权限、单据取号、打印模板、自动化
 *
 * 六张表共同点是「都以表定义为作用域、数据量小、读多写少」，故合并在一个模块文件，
 * 避免为每个小表单开文件。实例与修订这类高频写入表另置于 form-instance.ts。
 */

import type {
	DataScopeKind,
	FieldAccess,
	FormQuery,
	JsonValue,
	PrintNode,
} from "@fsdx/form-engine/schema";
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clientRole } from "./client-role";
import { pk, softDelete, timestamps } from "./columns";
import { formDefinition } from "./form-definition";

/** 数据视图类型：同一份数据的不同呈现方式 */
export type FormViewType =
	| "table"
	| "kanban"
	| "calendar"
	| "gallery"
	| "analytics";

/** 命名视图：保存筛选条件 + 列选择 + 视图类型，避免每次访问都要重配 */
export const formDataView = pgTable(
	"form_engine_data_view",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		viewType: varchar("view_type", { length: 16 })
			.$type<FormViewType>()
			.default("table")
			.notNull(),
		/** 与 ORM 无关的查询描述（formQuerySchema 校验） */
		query: jsonb("query").$type<FormQuery>().notNull(),
		/** 视图专属配置：看板分组字段、日历日期字段、列可见性等 */
		viewConfig: jsonb("view_config").$type<Record<string, JsonValue>>(),
		isDefault: boolean("is_default").default(false).notNull(),
		createdBy: uuid("created_by"),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		index("idx_form_engine_data_view_definition").on(table.definitionId),
	],
);

/** 字段级权限：角色 × 字段 × 访问级别（隐藏 / 只读 / 可写） */
export const formFieldPermission = pgTable(
	"form_engine_field_permission",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		roleId: uuid("role_id")
			.references(() => clientRole.id)
			.notNull(),
		/** 字段 key（含子表单内字段） */
		fieldKey: varchar("field_key", { length: 64 }).notNull(),
		access: varchar("access", { length: 8 })
			.$type<FieldAccess>()
			.default("write")
			.notNull(),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_form_engine_field_permission").on(
			table.definitionId,
			table.roleId,
			table.fieldKey,
		),
	],
);

/** 数据权限（行级）：表单级覆盖角色默认范围 */
export const formDataPermission = pgTable(
	"form_engine_data_permission",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		roleId: uuid("role_id")
			.references(() => clientRole.id)
			.notNull(),
		scope: varchar("scope", { length: 24 })
			.$type<DataScopeKind>()
			.default("self")
			.notNull(),
		/** scope = custom_depts 时生效 */
		customDeptIds: jsonb("custom_dept_ids").$type<string[]>(),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_form_engine_data_permission").on(
			table.definitionId,
			table.roleId,
		),
	],
);

/**
 * 单据取号表：事务内 UPDATE ... RETURNING 保证并发唯一
 * 不使用数据库序列——序列不随表单定义删除回收，且无法按周期重置
 */
export const formSerial = pgTable(
	"form_engine_serial",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		/** 周期键：按重置周期取 "all" / "2026" / "2026-12" / "2026-12-10" */
		periodKey: varchar("period_key", { length: 16 }).notNull(),
		current: integer("current").default(0).notNull(),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_form_engine_serial").on(
			table.definitionId,
			table.periodKey,
		),
	],
);

/** 打印模板：content 为 Tiptap 文档 JSON 子集，渲染由 form-engine 的纯函数完成 */
export const formPrintTemplate = pgTable(
	"form_engine_print_template",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		content: jsonb("content").$type<PrintNode>().notNull(),
		/** 纸张与页边距 */
		paperSize: varchar("paper_size", { length: 8 }).default("A4").notNull(),
		margin: varchar("margin", { length: 16 }).default("15mm").notNull(),
		isDefault: boolean("is_default").default(false).notNull(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		index("idx_form_engine_print_template_definition").on(table.definitionId),
	],
);

/** 自动化触发器 */
export type AutomationTrigger =
	| "on_create"
	| "on_update"
	| "schedule"
	| "on_import";

/** 自动化动作类型 */
export type AutomationActionType =
	| "notify"
	| "webhook"
	| "update_record"
	| "assign"
	| "run_formula"
	| "ai_action";

/** 单个动作：type + 该类型专属配置 */
export interface AutomationAction {
	type: AutomationActionType;
	config: Record<string, JsonValue>;
}

export const formAutomation = pgTable(
	"form_engine_automation",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		trigger: varchar("trigger", { length: 16 })
			.$type<AutomationTrigger>()
			.notNull(),
		/** on_update 时监听的字段 key 列表；空表示任意字段变更 */
		triggerFields: jsonb("trigger_fields").$type<string[]>(),
		/** 附加条件（表达式文本） */
		condition: text("condition"),
		/** schedule 触发的 cron 表达式 */
		cron: varchar("cron", { length: 64 }),
		actions: jsonb("actions").$type<AutomationAction[]>().notNull(),
		isEnabled: boolean("is_enabled").default(true).notNull(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		index("idx_form_engine_automation_definition").on(table.definitionId),
		// 定时触发需要按触发类型筛出启用项
		index("idx_form_engine_automation_enabled")
			.on(table.trigger)
			.where(sql`${table.isEnabled} = true and ${table.deletedAt} is null`),
	],
);
