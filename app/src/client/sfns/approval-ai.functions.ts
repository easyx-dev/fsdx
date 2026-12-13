/**
 * 审批 AI 会话 SFn：按「审批设计」场景读写多份会话
 *
 * 与表单设计同构：会话由客户端整份落库，服务端 AI 端点保持无状态。
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientPermGuard } from "#/middleware/client-auth";
import { CLIENT_PERMISSIONS } from "#/permissions/client-permissions";
import {
	deleteAiConversation,
	getAiConversation,
	listAiConversations,
	saveAiConversation,
} from "#/services/ai-conversation/ai-conversation.server";
import {
	APPROVAL_DESIGN_SCENE,
	APPROVAL_FLOW_SUBJECT,
} from "#/services/approval/approval.constants";

const conversationKeySchema = z.object({
	scene: z.literal(APPROVAL_DESIGN_SCENE),
	subjectType: z.literal(APPROVAL_FLOW_SUBJECT),
	subjectId: z.uuid(),
});

const messageSchema = z.object({
	id: z.string().min(1).max(120),
	role: z.enum(["user", "assistant"]),
	content: z.string().max(200_000),
	meta: z.record(z.string(), z.json()).optional(),
});

/** 读取最近会话或指定会话 */
export const getApprovalAiConversationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_AI)])
	.validator(
		conversationKeySchema.extend({ conversationId: z.uuid().optional() }),
	)
	.handler(async ({ data }) => getAiConversation(data, data.conversationId));

/** 历史会话列表 */
export const listApprovalAiConversationsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_AI)])
	.validator(conversationKeySchema)
	.handler(async ({ data }) => listAiConversations(data));

/** 整份保存会话 */
export const saveApprovalAiConversationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_AI)])
	.validator(
		z.object({
			key: conversationKeySchema,
			conversationId: z.uuid().nullable().optional(),
			messages: z.array(messageSchema).max(200),
		}),
	)
	.handler(async ({ data, context }) =>
		saveAiConversation({
			...data.key,
			conversationId: data.conversationId ?? null,
			messages: data.messages,
			ownerId: context.userId,
		}),
	);

/** 删除会话 */
export const deleteApprovalAiConversationSFn = createServerFn({
	method: "POST",
})
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_AI)])
	.validator(conversationKeySchema.extend({ conversationId: z.uuid() }))
	.handler(async ({ data }) => deleteAiConversation(data, data.conversationId));
