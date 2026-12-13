/**
 * 开放 API（用户令牌）：处理本人名下的审批任务
 * POST /api/user/approval/tasks/action
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { taskActionSchema } from "#/services/approval/approval-open.schemas";
import { actApprovalTaskForUser } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/tasks/action")({
	server: defineUserApiRoute({
		schema: taskActionSchema,
		handler: async ({ data, subject }) => actApprovalTaskForUser(subject, data),
	}),
});
