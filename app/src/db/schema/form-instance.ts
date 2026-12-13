/**
 * 表单实例与实例修订表
 *
 * 两条关键设计：
 * 1. 实例冻结「定义快照」——改表单定义后历史单据不会变形（字段不会凭空出现或丢失）；
 * 2. 修订表只增不改——字段级「谁在何时把某字段从 X 改成 Y」由相邻修订 diff 得出，
 *    写放大远小于逐字段日志表，且天然支持回退到任一修订。
 */

import type {
	FormSchema,
	JsonValue,
	RefSnapshotMap,
} from "@fsdx/form-engine/schema";
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { pk, softDelete, timestamps } from "./columns";
import { formDefinition } from "./form-definition";

/** 引用标签快照的类型由引擎定义（与渲染/快照解算共用同一份），此处仅做再导出 */
export type { RefSnapshotMap };

/**
 * 实例状态
 *
 * 草稿 → 已提交（无审批流的表单终态）/ 审批中 → 通过 / 驳回 / 退回修改 / 终止。
 * 退回后发起人可编辑重提，重提回到 approving。
 */
export type FormInstanceStatus =
	| "draft"
	| "submitted"
	| "approving"
	| "returned"
	| "approved"
	| "rejected"
	| "canceled";

export const formInstance = pgTable(
	"form_engine_instance",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		/** 提交时的定义版本：与 schemaSnapshot 一起保证历史自洽 */
		definitionVersion: integer("definition_version").notNull(),
		/** 实例创建时的定义快照（冻结） */
		schemaSnapshot: jsonb("schema_snapshot").$type<FormSchema>().notNull(),
		/** 表单数据：字段 key → 值（引用字段只存 refId） */
		data: jsonb("data").$type<Record<string, JsonValue>>().notNull(),
		/** 提交时冻结的引用标签快照；草稿阶段为空 */
		refSnapshot: jsonb("ref_snapshot").$type<RefSnapshotMap>(),
		status: varchar("status", { length: 16 })
			.$type<FormInstanceStatus>()
			.default("draft")
			.notNull(),
		/**
		 * 提交人 id：管理端代填时为 admin_user.id，员工端提交时为 client_user.id，
		 * 故不加单表外键，改用 submitterKind 区分（与修订表的 actor kind 口径一致）。
		 * 数据权限的「本人」范围按 client 身份比对。
		 */
		submitterId: uuid("submitter_id").notNull(),
		submitterKind: varchar("submitter_kind", { length: 16 })
			.$type<"client" | "admin">()
			.default("client")
			.notNull(),
		submittedAt: timestamp("submitted_at", { withTimezone: true }),
		/** 存在待生成的 AI 字段：定时任务据此批量填充，避免全表扫描 */
		aiPending: boolean("ai_pending").default(false).notNull(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		// 列表与统计的主查询路径：按定义 + 时间收窄
		index("idx_form_engine_instance_definition_time").on(
			table.definitionId,
			table.createdAt.desc(),
		),
		index("idx_form_engine_instance_submitter").on(table.submitterId),
		// 等值筛选走一个 GIN 索引即可覆盖全部动态 key（jsonb_path_ops 更省空间、等值更快）
		index("idx_form_engine_instance_data_gin").using(
			"gin",
			sql`${table.data} jsonb_path_ops`,
		),
		// AI 待生成的待办队列：部分索引，仅覆盖需要处理的少量行
		index("idx_form_engine_instance_ai_pending")
			.on(table.createdAt)
			.where(sql`${table.aiPending} = true`),
	],
);

/** 修订来源 */
export type FormRevisionSource =
	| "submit"
	| "edit"
	| "ai"
	| "import"
	| "automation"
	| "api"
	| "approval";

/** 变更者类型：修订可能由管理员、客户端用户、系统任务或 API 造成，故不做单表外键 */
export type FormRevisionActorKind = "admin" | "client" | "system" | "api";

export const formInstanceRevision = pgTable(
	"form_engine_instance_revision",
	{
		...pk(),
		instanceId: uuid("instance_id")
			.references(() => formInstance.id)
			.notNull(),
		/** 实例内递增的修订号，从 1 开始 */
		revision: integer("revision").notNull(),
		data: jsonb("data").$type<Record<string, JsonValue>>().notNull(),
		refSnapshot: jsonb("ref_snapshot").$type<RefSnapshotMap>(),
		changedBy: uuid("changed_by"),
		changedByKind: varchar("changed_by_kind", { length: 16 })
			.$type<FormRevisionActorKind>()
			.default("client")
			.notNull(),
		source: varchar("source", { length: 16 })
			.$type<FormRevisionSource>()
			.default("edit")
			.notNull(),
		changedAt: timestamp("changed_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		// 同一实例的修订号唯一，回退时按修订号定位
		uniqueIndex("uq_form_engine_instance_revision").on(
			table.instanceId,
			table.revision,
		),
		index("idx_form_engine_instance_revision_instance").on(
			table.instanceId,
			table.revision.desc(),
		),
	],
);
