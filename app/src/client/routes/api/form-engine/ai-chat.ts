/**
 * 表单 AI 对话流式端点（Server Route）
 * URL: /api/form-engine/ai-chat
 *
 * 协议：AG-UI `RunAgentInput` 请求体 + AG-UI SSE 事件流（TanStack AI 标准形态）；
 * 画布快照与选中字段经 `forwardedProps` 透传。鉴权：客户端权限 `form-engine:ai`；
 * 对话持久化由客户端经通用会话 SFn 完成，本端点保持无状态。
 */

import { readAiChatStreamRequest } from "@fsdx/ai-chat/server";
import { formSchema } from "@fsdx/form-engine/schema";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientPermRouteGuard } from "#/middleware/client-auth";
import { CLIENT_PERMISSIONS } from "#/permissions/client-permissions";
import { createFormAiChatResponse } from "#/services/form-engine/form-ai-chat.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { getRequestOperator } from "#/shared-services/request-context";

const formAiChatRequestSchema = z
	.object({
		/** AG-UI wire 消息（正文提取与角色过滤由通用骨架完成） */
		messages: z.array(z.unknown()).min(1).max(100),
		forwardedProps: z
			.object({
				/** 画布当前 DSL（含未保存改动） */
				schema: formSchema,
				/** 选中字段的 key 路径 */
				selection: z.array(z.string().min(1).max(300)).max(20).optional(),
			})
			.passthrough(),
		threadId: z.string().max(200).optional(),
		runId: z.string().max(200).optional(),
	})
	.passthrough();

export const Route = createFileRoute("/api/form-engine/ai-chat")({
	server: {
		middleware: [clientPermRouteGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AI)],
		handlers: {
			POST: async ({ request }) => {
				const body: unknown = await request.json().catch(() => undefined);
				const parsed = formAiChatRequestSchema.safeParse(body);
				const payload = parsed.success
					? readAiChatStreamRequest(parsed.data)
					: null;
				if (!parsed.success || !payload || payload.messages.length === 0) {
					return new Response(
						JSON.stringify({
							error: "请求体不是合法的表单对话格式",
						}),
						{ status: 400, headers: { "Content-Type": "application/json" } },
					);
				}

				const operator = getRequestOperator();
				logCrud(
					{
						id: operator.id ?? "unknown",
						username: operator.username ?? operator.id ?? "unknown",
					},
					"form-engine",
					"ai_chat",
					undefined,
					{ operatorType: "client" },
				);

				const { forwardedProps } = parsed.data;
				return createFormAiChatResponse(
					{
						messages: payload.messages,
						schema: forwardedProps.schema,
						selection: forwardedProps.selection ?? [],
					},
					request.signal,
					{ threadId: payload.threadId, runId: payload.runId },
				);
			},
		},
	},
});
