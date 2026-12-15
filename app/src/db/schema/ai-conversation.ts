/**
 * 通用 AI 对话表：按场景 + 主体存多份 jsonb 会话
 *
 * 不建业务专用表：`scene` / `subject_type` / `subject_id` 三元组定位主体，
 * 同一主体可保留多份历史会话（按 updated_at 排序取最近一份）；
 * 后续报表、自动化、审批模板等 AI 能力可复用同一张表，消息结构由通用类型约束。
 */

import type { AiChatMessage } from "@fsdx/ai-chat/types";
import {
	index,
	jsonb,
	pgTable,
	text,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { pk, softDelete, timestamps } from "./columns";

export const aiConversation = pgTable(
	"ai_conversation",
	{
		...pk(),
		/** 能力场景（如 demo.design） */
		scene: varchar("scene", { length: 64 }).notNull(),
		/** 主体类型（如 form-definition） */
		subjectType: varchar("subject_type", { length: 64 }).notNull(),
		/** 主体 id（同主体的历史会话共享此值） */
		subjectId: uuid("subject_id").notNull(),
		/** 会话归属人（客户端用户）：会话按人隔离，列表 / 取 / 覆盖 / 删都按它过滤 */
		ownerId: uuid("owner_id"),
		/** 会话标题（首条用户指令自动截断） */
		title: text("title"),
		/** 完整消息列表（含产物原文与领域附加元数据） */
		messages: jsonb("messages").$type<AiChatMessage[]>().default([]).notNull(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		index("idx_ai_conversation_subject").on(table.subjectId),
		// 历史列表与「最近会话」都按主体 + 更新时间取，避免全表排序
		index("idx_ai_conversation_subject_updated").on(
			table.subjectId,
			table.updatedAt,
		),
	],
);
