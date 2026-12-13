/**
 * 审批 AI 对话流式端点
 * URL: /api/approval/ai-chat
 *
 * 协议与表单端点一致：AG-UI `RunAgentInput` + SSE；流程图快照与字段清单经
 * `forwardedProps` 透传。鉴权：客户端权限 `approval:ai`。
 */

import { readAiChatStreamRequest } from "@fsdx/ai-chat/server";
import {
	type ApprovalFlowConfig,
	approvalFlowConfigSchema,
} from "@fsdx/approval/schema";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { clientPermRouteGuard } from "#/middleware/client-auth";
import { CLIENT_PERMISSIONS } from "#/permissions/client-permissions";
import { createApprovalAiChatResponse } from "#/services/approval/approval-ai-chat.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { getRequestOperator } from "#/shared-services/request-context";

const approvalAiChatRequestSchema = z
	.object({
		messages: z.array(z.unknown()).min(1).max(100),
		forwardedProps: z
			.object({
				config: approvalFlowConfigSchema,
				selection: z.array(z.string().min(1).max(64)).max(20).optional(),
				fields: z
					.array(
						z.object({
							key: z.string().min(1).max(100),
							label: z.string().min(1).max(200),
							type: z.string().max(40).optional(),
						}),
					)
					.max(300)
					.optional(),
			})
			.passthrough(),
		threadId: z.string().max(200).optional(),
		runId: z.string().max(200).optional(),
	})
	.passthrough();

export const Route = createFileRoute("/api/approval/ai-chat")({
	server: {
		middleware: [clientPermRouteGuard(CLIENT_PERMISSIONS.APPROVAL_AI)],
		handlers: {
			POST: async ({ request }) => {
				const body: unknown = await request.json().catch(() => undefined);
				const parsed = approvalAiChatRequestSchema.safeParse(body);
				const payload = parsed.success
					? readAiChatStreamRequest(parsed.data)
					: null;
				if (!parsed.success || !payload || payload.messages.length === 0) {
					return new Response(
						JSON.stringify({ error: "请求体不是合法的审批对话格式" }),
						{ status: 400, headers: { "Content-Type": "application/json" } },
					);
				}

				const operator = getRequestOperator();
				logCrud(
					{
						id: operator.id ?? "unknown",
						username: operator.username ?? operator.id ?? "unknown",
					},
					"approval",
					"ai_chat",
					undefined,
					{ operatorType: "client" },
				);

				const { forwardedProps } = parsed.data;
				return createApprovalAiChatResponse(
					{
						messages: payload.messages,
						config: forwardedProps.config as ApprovalFlowConfig,
						selection: forwardedProps.selection ?? [],
						fields: forwardedProps.fields ?? [],
					},
					request.signal,
					{ threadId: payload.threadId, runId: payload.runId },
				);
			},
		},
	},
});
