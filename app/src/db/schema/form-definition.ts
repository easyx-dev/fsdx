/**
 * 表单定义、发布版本与草稿表
 *
 * 生命周期参照 Power Apps / Form.io：
 * - 定义表只存元数据与发布指针；已发布版本不可变；
 * - 草稿是独立的唯一一份可变工作副本（form_engine_definition_draft）；
 * - 发布把草稿固化为不可变版本，并把定义指向该版本；
 * - 版本切换以旧发布版本为基线写入草稿，发布后形成新版本。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { pk, softDelete, sortable, timestamps } from "./columns";

/** 版本来源：人工编辑 / AI 生成 */
export type FormDefinitionVersionSource = "manual" | "ai";

export const formDefinition = pgTable(
	"form_engine_definition",
	{
		...pk(),
		/** 业务类型标识：对外引用与将来与流程定义绑定的凭据 */
		code: varchar("code", { length: 64 }).notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		description: text("description"),
		/**
		 * 最近发布版本；下架后仍保留，供管理/报表按发布 schema 读取。
		 * 不建外键：定义与版本互相引用，保持写入顺序简单。
		 */
		publishedVersionId: uuid("published_version_id"),
		/** 员工侧是否可见（下架只改这个布尔，不丢发布版本） */
		isPublished: boolean("is_published").default(false).notNull(),
		...sortable(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		// 编码是业务类型标识，软删后允许复用同一编码
		uniqueIndex("uq_form_engine_definition_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);

export const formDefinitionVersion = pgTable(
	"form_engine_definition_version",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		/** 发布版本号：首次发布为 1，之后只在发布新内容时递增 */
		version: integer("version").notNull(),
		/** 发布时的完整 DSL 快照（不可变） */
		schema: jsonb("schema").$type<FormSchema>().notNull(),
		source: varchar("source", { length: 16 })
			.$type<FormDefinitionVersionSource>()
			.default("manual")
			.notNull(),
		/** AI 生成时保留原始指令，便于回溯「这句指令产出了什么」 */
		aiPrompt: text("ai_prompt"),
		/** 发布操作者（客户端用户） */
		createdBy: uuid("created_by"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		// 同一表单的版本号唯一，版本切换按版本号定位
		uniqueIndex("uq_form_engine_definition_version").on(
			table.definitionId,
			table.version,
		),
		index("idx_form_engine_definition_version_definition").on(
			table.definitionId,
		),
	],
);

export const formDefinitionDraft = pgTable(
	"form_engine_definition_draft",
	{
		...pk(),
		definitionId: uuid("definition_id")
			.references(() => formDefinition.id)
			.notNull(),
		/** 发布时将使用的版本号（当前发布号 + 1） */
		version: integer("version").notNull(),
		/** 草稿基于哪个发布版本；0 表示从未发布 */
		baseVersion: integer("base_version").default(0).notNull(),
		/** 草稿 DSL（可反复覆盖，只做结构校验） */
		schema: jsonb("schema").$type<FormSchema>().notNull(),
		source: varchar("source", { length: 16 })
			.$type<FormDefinitionVersionSource>()
			.default("manual")
			.notNull(),
		/** 草稿期间的 AI 指令，发布时写入版本 */
		aiPrompt: text("ai_prompt"),
		updatedBy: uuid("updated_by"),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		// 每个定义同时只有一份草稿
		uniqueIndex("uq_form_engine_definition_draft").on(table.definitionId),
	],
);
