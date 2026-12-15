/**
 * 通用 AI 会话存取：按场景 + 主体 + 归属人维护多份 jsonb 会话
 *
 * 与具体业务解耦：调用方负责 scene/subjectType 语义与消息结构；
 * 这里只做「列表 / 取 / 整份覆盖（新建或更新）/ 软删」，不解释消息内容。
 */

import type { AiChatJsonValue, AiChatMessage } from "@fsdx/ai-chat/types";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { aiConversation } from "#/db/schema";

/** 单个主体保留的历史会话上限 */
const MAX_SESSION_COUNT = 50;
/** 自动标题的最大长度 */
const MAX_TITLE_LENGTH = 24;

/**
 * 会话定位键
 *
 * `ownerId` 是访问边界而非留痕字段：四个入口的 where 都带它，故同场景同主体下
 * 各人只看得到、只覆盖得了、只删得掉自己的会话；调用方必须传登录态用户 id。
 */
export interface AiConversationKey {
	scene: string;
	subjectType: string;
	subjectId: string;
	/** 会话归属人（客户端用户 id） */
	ownerId: string;
}

export interface AiConversationSummary {
	id: string;
	title: string | null;
	/** ISO 字符串，便于跨端传输 */
	updatedAt: string;
}

export interface AiConversationSnapshot {
	id: string;
	messages: AiChatMessage[];
}

export interface SaveAiConversationInput extends AiConversationKey {
	/** 目标会话 id；为空时新建一份 */
	conversationId?: string | null;
	messages: AiChatMessage[];
	/** 显式标题；缺省沿用已有标题或按首条指令生成 */
	title?: string | null;
}

/** 会话标题：首条用户指令压平空白后截断 */
export function deriveConversationTitle(
	messages: readonly AiChatMessage[],
): string | null {
	const first = messages.find(
		(message) => message.role === "user" && message.content.trim(),
	);
	if (!first) return null;
	const text = first.content.replace(/\s+/g, " ").trim();
	return text.length > MAX_TITLE_LENGTH
		? `${text.slice(0, MAX_TITLE_LENGTH)}…`
		: text;
}

/** 旧数据兼容：历史版本把 status/instruction 存在顶层，读取时归并进 meta */
function normalizeMessages(raw: unknown): AiChatMessage[] {
	if (!Array.isArray(raw)) return [];
	return raw.map((item) => {
		const message = item as AiChatMessage & {
			status?: AiChatJsonValue;
			instruction?: AiChatJsonValue;
		};
		const meta = message.meta ? { ...message.meta } : {};
		if (message.status !== undefined && meta.status === undefined) {
			meta.status = message.status;
		}
		if (message.instruction !== undefined && meta.instruction === undefined) {
			meta.instruction = message.instruction;
		}
		const normalized: AiChatMessage = {
			id: message.id,
			role: message.role,
			content: message.content,
		};
		if (Object.keys(meta).length > 0) normalized.meta = meta;
		return normalized;
	});
}

/** 会话定位条件（三元素 + 归属人），四个入口共用，避免某处漏掉归属人而越界读写 */
function keyConditions(key: AiConversationKey) {
	return [
		eq(aiConversation.scene, key.scene),
		eq(aiConversation.subjectType, key.subjectType),
		eq(aiConversation.subjectId, key.subjectId),
		eq(aiConversation.ownerId, key.ownerId),
		isNull(aiConversation.deletedAt),
	];
}

/** 历史会话列表（本人，按更新时间倒序） */
export async function listAiConversations(
	key: AiConversationKey,
	limit: number = MAX_SESSION_COUNT,
): Promise<AiConversationSummary[]> {
	const rows = await db
		.select({
			id: aiConversation.id,
			title: aiConversation.title,
			updatedAt: aiConversation.updatedAt,
		})
		.from(aiConversation)
		.where(and(...keyConditions(key)))
		.orderBy(desc(aiConversation.updatedAt))
		.limit(limit);
	return rows.map((row) => ({
		id: row.id,
		title: row.title,
		updatedAt: row.updatedAt.toISOString(),
	}));
}

/** 读取本人的会话：传 id 取指定会话，缺省取最近更新的一份；不属于本人时按不存在处理 */
export async function getAiConversation(
	key: AiConversationKey,
	conversationId?: string,
): Promise<AiConversationSnapshot | null> {
	const conditions = keyConditions(key);
	if (conversationId) {
		conditions.push(eq(aiConversation.id, conversationId));
	}
	const [row] = await db
		.select({ id: aiConversation.id, messages: aiConversation.messages })
		.from(aiConversation)
		.where(and(...conditions))
		.orderBy(desc(aiConversation.updatedAt))
		.limit(1);
	return row ? { id: row.id, messages: normalizeMessages(row.messages) } : null;
}

/**
 * 整份保存本人的会话：带 conversationId 时更新，否则新建并返回新 id
 *
 * 传了 id 但它不属于本人（或已删）时**不报错、也不覆盖**，改为新建一份——别人的会话内容
 * 一个字都不该被写，用户自己的消息也不会丢。
 */
export async function saveAiConversation(
	input: SaveAiConversationInput,
): Promise<{ id: string }> {
	if (input.conversationId) {
		const [existing] = await db
			.select({ id: aiConversation.id, title: aiConversation.title })
			.from(aiConversation)
			.where(
				and(
					eq(aiConversation.id, input.conversationId),
					...keyConditions(input),
				),
			)
			.limit(1);
		if (existing) {
			await db
				.update(aiConversation)
				.set({
					messages: input.messages,
					title:
						input.title ??
						existing.title ??
						deriveConversationTitle(input.messages),
					updatedAt: new Date(),
				})
				.where(eq(aiConversation.id, existing.id));
			return { id: existing.id };
		}
	}

	const [inserted] = await db
		.insert(aiConversation)
		.values({
			scene: input.scene,
			subjectType: input.subjectType,
			subjectId: input.subjectId,
			ownerId: input.ownerId,
			title: input.title ?? deriveConversationTitle(input.messages),
			messages: input.messages,
		})
		.returning({ id: aiConversation.id });
	return { id: inserted.id };
}

/** 删除本人的指定会话（软删，历史列表不再展示）；不属于本人时静默无操作 */
export async function deleteAiConversation(
	key: AiConversationKey,
	conversationId: string,
): Promise<void> {
	await db
		.update(aiConversation)
		.set({ deletedAt: new Date(), updatedAt: new Date() })
		.where(and(eq(aiConversation.id, conversationId), ...keyConditions(key)));
}
