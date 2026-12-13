/**
 * 编排器 AI 对话控制器：通用工作台的审批适配层
 *
 * 发送时携带当前流程快照与选中节点；助手正文剥离补丁块，补丁处置状态写入消息 meta。
 */

import { type AiChatController, useAiChat } from "@fsdx/ai-chat/react";
import { useCallback, useMemo, useRef } from "react";
import type { ApprovalFlowConfig } from "../../schema";
import type { ApprovalAiChatConfig, ApprovalPatchStatus } from "../types";

/** 发送上下文 */
export interface ApprovalAiSendContext {
	config: ApprovalFlowConfig;
	selectedNodeId: string | null;
}

export interface ApprovalAiChatController extends AiChatController {
	statuses: Record<string, ApprovalPatchStatus>;
	markStatus: (messageId: string, status: ApprovalPatchStatus) => void;
}

export function useApprovalAiChat(
	config: ApprovalAiChatConfig | undefined,
	getRequestExtras: () => ApprovalAiSendContext,
): ApprovalAiChatController {
	const onAppliedRef = useRef(config?.onApplied);
	onAppliedRef.current = config?.onApplied;
	const onAssistantFinishedRef = useRef(config?.onAssistantFinished);
	onAssistantFinishedRef.current = config?.onAssistantFinished;

	const controller = useAiChat(
		config
			? {
					canUse: config.canUse,
					endpoint: config.endpoint,
					scopeId: config.flowId,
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
							config: context.config,
							selection: context.selectedNodeId ? [context.selectedNodeId] : [],
						};
					},
				}
			: undefined,
	);

	const statuses = useMemo(() => {
		const result: Record<string, ApprovalPatchStatus> = {};
		for (const [messageId, meta] of Object.entries(controller.messageMeta)) {
			const status = (meta as { status?: ApprovalPatchStatus } | undefined)
				?.status;
			if (status === "applied" || status === "discarded") {
				result[messageId] = status;
			}
		}
		return result;
	}, [controller.messageMeta]);

	const markStatus = useCallback(
		(messageId: string, status: ApprovalPatchStatus) => {
			const instruction = controller.instructionOf(messageId);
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
