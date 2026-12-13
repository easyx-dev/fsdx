/**
 * 开放 API（用户令牌）：我的待办
 * POST /api/user/approval/tasks/query
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { userTaskQuerySchema } from "#/services/approval/approval-open.schemas";
import { queryUserApprovalTasks } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/tasks/query")({
	server: defineUserApiRoute({
		schema: userTaskQuerySchema,
		handler: async ({ subject }) => queryUserApprovalTasks(subject),
	}),
});
