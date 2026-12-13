/**
 * 通用 AI 会话 SFn：按场景 + 主体读写多份 jsonb 会话
 *
 * 当前只开放「表单设计」场景（权限 `form-engine:ai`）；会话由客户端在工作台
 * 结束时整份落库，服务端 AI 端点保持无状态。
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
	FORM_DEFINITION_SUBJECT,
	FORM_DESIGN_SCENE,
} from "#/services/form-engine/form-engine.constants";

const conversationKeySchema = z.object({
	scene: z.literal(FORM_DESIGN_SCENE),
	subjectType: z.literal(FORM_DEFINITION_SUBJECT),
	subjectId: z.uuid(),
});

const messageSchema = z.object({
	id: z.string().min(1).max(120),
	role: z.enum(["user", "assistant"]),
	content: z.string().max(200_000),
	/** 领域附加元数据（如补丁处置状态），服务端原样存取 */
	meta: z.record(z.string(), z.json()).optional(),
});

/** 读取当前主体最近会话，或指定 id 的会话 */
export const getAiConversationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AI)])
	.validator(
		conversationKeySchema.extend({ conversationId: z.uuid().optional() }),
	)
	.handler(async ({ data }) => getAiConversation(data, data.conversationId));

/** 历史会话列表 */
export const listAiConversationsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AI)])
	.validator(conversationKeySchema)
	.handler(async ({ data }) => listAiConversations(data));

/** 整份保存会话（新建或更新），返回会话 id */
export const saveAiConversationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AI)])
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

/** 删除指定会话 */
export const deleteAiConversationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AI)])
	.validator(conversationKeySchema.extend({ conversationId: z.uuid() }))
	.handler(async ({ data }) => deleteAiConversation(data, data.conversationId));
