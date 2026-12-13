/**
 * 通用 AI 对话流式端点（Server Route）
 * URL: /api/ai-chat-stream
 *
 * 协议：AG-UI `RunAgentInput` 请求体 + AG-UI SSE 事件流，供 `@fsdx/ai-chat/react`
 * 的通用工作台消费（OpenAI 兼容的 `/api/ai-chat` 保留给富文本编辑器）。
 * 鉴权：管理端 AI_CHAT 权限；审计：每次生成写入操作日志。
 */

import { readAiChatStreamRequest } from "@fsdx/ai-chat/server";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { adminPermRouteGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import { createAiChatResponse } from "#/services/ai-chat/ai-chat.server";
import { logOperation } from "#/shared-services/operation-log/operation-log.server";
import { getRequestOperator } from "#/shared-services/request-context";

const aiChatStreamRequestSchema = z
	.object({
		messages: z.array(z.unknown()).min(1).max(100),
		forwardedProps: z
			.object({
				/** 系统提示（客户端透传，空串等价于不插） */
				systemPrompt: z.string().max(4000).optional(),
				/** 本轮图片附件（结构由通用骨架再校验） */
				attachments: z.array(z.unknown()).max(6).optional(),
			})
			.passthrough()
			.optional(),
		threadId: z.string().max(200).optional(),
		runId: z.string().max(200).optional(),
	})
	.passthrough();

export const Route = createFileRoute("/api/ai-chat-stream")({
	server: {
		middleware: [adminPermRouteGuard(ADMIN_PERMISSIONS.AI_CHAT)],
		handlers: {
			POST: async ({ request }) => {
				const body: unknown = await request.json().catch(() => undefined);
				const parsed = aiChatStreamRequestSchema.safeParse(body);
				const payload = parsed.success
					? readAiChatStreamRequest(parsed.data)
					: null;
				if (!parsed.success || !payload || payload.messages.length === 0) {
					return new Response(
						JSON.stringify({ error: "请求体不是合法的对话格式" }),
						{ status: 400, headers: { "Content-Type": "application/json" } },
					);
				}

				// 审计：发起一次 AI 生成（fire-and-forget，操作人由鉴权中间件注入 ALS）
				const operator = getRequestOperator();
				logOperation({
					operatorId: operator.id,
					operatorName: operator.username ?? operator.id ?? "unknown",
					module: "ai-chat",
					action: "chat",
					targetType: "ai-chat",
					detail: { messageCount: payload.messages.length },
				});

				const systemPrompt =
					typeof payload.forwardedProps.systemPrompt === "string"
						? payload.forwardedProps.systemPrompt
						: undefined;
				return createAiChatResponse(
					{
						messages: payload.messages,
						systemPrompt,
						attachments: payload.attachments,
						threadId: payload.threadId,
						runId: payload.runId,
					},
					request.signal,
				);
			},
		},
	},
});
