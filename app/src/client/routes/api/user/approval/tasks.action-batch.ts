/**
 * 开放 API（用户令牌）：批量处理待办
 * POST /api/user/approval/tasks/action-batch
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { taskBatchActionSchema } from "#/services/approval/approval-open.schemas";
import { actApprovalTasksBatchForUser } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/tasks/action-batch")({
	server: defineUserApiRoute({
		schema: taskBatchActionSchema,
		handler: async ({ data, subject }) =>
			actApprovalTasksBatchForUser(subject, data),
	}),
});
