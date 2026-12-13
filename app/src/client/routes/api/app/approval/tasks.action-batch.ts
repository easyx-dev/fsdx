/**
 * 开放 API（应用令牌）：批量处理任意待办
 * POST /api/app/approval/tasks/action-batch
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { taskBatchActionSchema } from "#/services/approval/approval-open.schemas";
import { actApprovalTasksBatchForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/tasks/action-batch")({
	server: defineAppApiRoute({
		schema: taskBatchActionSchema,
		handler: async ({ data, subject }) =>
			actApprovalTasksBatchForApp(subject, data),
	}),
});
