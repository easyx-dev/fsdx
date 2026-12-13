/**
 * 通用 AI 对话编排（AG-UI 端点）
 *
 * 把请求侧消息归一为模型消息：本轮图片升格为多模态 content parts，
 * 系统提示由端点透传；流式转发、SSE 编码统一交给 `@fsdx/ai-chat/server`。
 */

import { createAiChatStreamResponse } from "@fsdx/ai-chat/server";
import type { AiChatImageInput } from "@fsdx/ai-chat/types";
import type { ModelMessage } from "@tanstack/ai";
import { streamAiChat } from "#/shared-services/ai/ai.server";

/** 通用对话请求（已由端点解析并校验） */
export interface AiChatStreamInput {
	messages: Array<{ role: "user" | "assistant"; content: string }>;
	/** 系统提示（客户端经 forwardedProps 透传，空串表示不插） */
	systemPrompt?: string;
	/** 本轮图片（data URL） */
	attachments: readonly AiChatImageInput[];
	threadId?: string;
	runId?: string;
}

/** data URL → 纯 base64（AG-UI DataSource 的 value 不带前缀） */
function base64Of(dataUrl: string): string {
	const comma = dataUrl.indexOf(",");
	return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
}

/** 本轮图片挂到最后一条用户消息上（多模态 content parts） */
function withAttachments(
	messages: readonly { role: "user" | "assistant"; content: string }[],
	attachments: readonly AiChatImageInput[],
): ModelMessage[] {
	const modelMessages: ModelMessage[] = messages.map((message) => ({
		role: message.role,
		content: message.content,
	}));
	if (attachments.length === 0) return modelMessages;

	for (let index = modelMessages.length - 1; index >= 0; index--) {
		if (modelMessages[index].role !== "user") continue;
		const text = modelMessages[index].content;
		modelMessages[index] = {
			role: "user",
			content: [
				{ type: "text", content: typeof text === "string" ? text : "" },
				...attachments.map((attachment) => ({
					type: "image" as const,
					source: {
						type: "data" as const,
						value: base64Of(attachment.dataUrl),
						mimeType: attachment.mimeType,
					},
				})),
			],
		};
		break;
	}
	return modelMessages;
}

/** 构建 AG-UI 流式响应（无产物校验，纯对话） */
export function createAiChatResponse(
	input: AiChatStreamInput,
	requestSignal: AbortSignal,
): Response {
	const systemPrompt = input.systemPrompt?.trim() ?? "";
	return createAiChatStreamResponse({
		input,
		messages: input.messages,
		requestSignal,
		threadId: input.threadId,
		runId: input.runId,
		attachments: input.attachments,
		prepare: async () => ({
			systemPrompt,
			validate: () => null,
			buildRepairMessage: () => "",
		}),
		runModel: ({
			messages,
			systemPrompt: prompt,
			abortController,
			attachments,
		}) =>
			streamAiChat({
				messages: withAttachments(messages, attachments),
				systemPrompts: prompt ? [prompt] : undefined,
				abortController,
			}),
	});
}
