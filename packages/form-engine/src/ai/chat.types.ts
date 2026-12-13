/**
 * 表单 AI 创作的消息记录：对话持久化与重载共用
 *
 * 基础结构（id/role/content/meta）沿用通用对话消息；表单补丁的处置状态
 * 与触发指令放在 `meta` 里，由设计器面板解释。
 */

import type { AiChatMessage } from "@fsdx/ai-chat/types";

/** 对话消息角色 */
export type FormAiChatRole = "user" | "assistant";

/** 候选补丁的人工处置状态 */
export type FormAiChatMessageStatus = "applied" | "discarded";

/** 表单对话的消息附加数据（持久化在 meta） */
export interface FormChatMeta {
	/** 仅 assistant：补丁处置状态 */
	status?: FormAiChatMessageStatus;
	/** 仅 assistant：触发本轮的用户指令（保存版本时记录 aiPrompt） */
	instruction?: string;
}

/** 表单对话消息（通用结构 + 表单 meta 语义） */
export type FormAiChatMessage = AiChatMessage;
