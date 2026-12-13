/**
 * 设计器 AI 对话控制器：通用对话工作台的表单适配层
 *
 * 通用层（`@fsdx/ai-chat`）负责多会话、流式与落库；这里只做表单语义：
 * 发送时带画布快照、助手历史剥离补丁块、补丁处置状态映射到消息 meta。
 */

import { type AiChatController, useAiChat } from "@fsdx/ai-chat/react";
import type { AiChatMessage, AiChatSessionSummary } from "@fsdx/ai-chat/types";
import type { UIMessage } from "@tanstack/ai-react";
import { useCallback, useMemo, useRef } from "react";
import type {
	FormAiChatMessageStatus,
	FormChatMeta,
} from "../../ai/chat.types";
import type { FormSchema } from "../../schema/form.types";

/** 补丁应用的确认方式：候选卡片人工确认 / 回复完成自动应用 */
export type FormAiApplyMode = "confirm" | "auto";

/** 宿主注入的 AI 对话配置（端点、会话存取） */
export interface FormAiChatConfig {
	/** 是否可用（无权或只读时整个 AI Tab 置灰） */
	canUse: boolean;
	/** 流式端点（如 /api/form-engine/ai-chat） */
	endpoint: string;
	/** 当前表单 id（切换表单时重新加载会话） */
	formId: string;
	/** 最近一次更新的会话；无会话返回 null */
	getLatestSession: () => Promise<{
		id: string;
		messages: AiChatMessage[];
	} | null>;
	/** 历史会话列表（按更新时间倒序） */
	listSessions: () => Promise<AiChatSessionSummary[]>;
	/** 按 id 加载会话 */
	loadSession: (sessionId: string) => Promise<AiChatMessage[]>;
	/** 整份保存；sessionId 为空时新建 */
	saveSession: (
		messages: AiChatMessage[],
		sessionId: string | null,
	) => Promise<{ id: string }>;
	/** 删除会话 */
	deleteSession: (sessionId: string) => Promise<void>;
	/** 补丁被应用到画布后通知宿主（用于记录 aiPrompt 版本） */
	onApplied?: (instruction: string) => void;
	/** 助手一轮回复完成（非流式）时回调，供设计器做自动确认 */
	onAssistantFinished?: (message: UIMessage) => void;
}

/** 发送时带上的画布快照（由设计器控制器提供） */
export interface FormAiSendContext {
	schema: FormSchema;
	/** 选中字段的 key 路径 */
	selection: readonly string[];
}

export interface FormAiChatController extends AiChatController {
	/** 助手消息的补丁处置状态（从 meta 派生） */
	statuses: Record<string, FormAiChatMessageStatus>;
	/** 标记补丁已应用/已忽略（写入 meta 并触发持久化） */
	markStatus: (messageId: string, status: FormAiChatMessageStatus) => void;
}

export function useFormAiChat(
	config: FormAiChatConfig | undefined,
	getRequestExtras: () => FormAiSendContext,
): FormAiChatController {
	const onAppliedRef = useRef(config?.onApplied);
	onAppliedRef.current = config?.onApplied;
	const onAssistantFinishedRef = useRef(config?.onAssistantFinished);
	onAssistantFinishedRef.current = config?.onAssistantFinished;

	const controller = useAiChat(
		config
			? {
					canUse: config.canUse,
					endpoint: config.endpoint,
					scopeId: config.formId,
					getLatestSession: config.getLatestSession,
					listSessions: config.listSessions,
					loadSession: config.loadSession,
					saveSession: config.saveSession,
					deleteSession: config.deleteSession,
					onAssistantFinished: (message) =>
						onAssistantFinishedRef.current?.(message),
					buildRequestExtras: () => {
						const context = getRequestExtras();
						return {
							schema: context.schema,
							selection: [...context.selection],
						};
					},
				}
			: undefined,
	);

	const statuses = useMemo(() => {
		const result: Record<string, FormAiChatMessageStatus> = {};
		for (const [messageId, meta] of Object.entries(controller.messageMeta)) {
			const status = (meta as FormChatMeta | undefined)?.status;
			if (status === "applied" || status === "discarded") {
				result[messageId] = status;
			}
		}
		return result;
	}, [controller.messageMeta]);

	const markStatus = useCallback(
		(messageId: string, status: FormAiChatMessageStatus) => {
			const instruction = controller.instructionOf(messageId);
			// 合并现有 meta（思考内容、图片附件等不能因状态变更被覆盖）
			controller.updateMessageMeta(messageId, {
				...(controller.messageMeta[messageId] ?? {}),
				status,
				...(instruction ? { instruction } : {}),
			});
			if (status === "applied" && instruction) {
				onAppliedRef.current?.(instruction);
			}
		},
		[controller],
	);

	return { ...controller, statuses, markStatus };
}
