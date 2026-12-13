/**
 * 开放 API（应用令牌）：全量任务列表
 * POST /api/app/approval/tasks/all
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { appTaskQuerySchema } from "#/services/approval/approval-open.schemas";
import { queryAppApprovalTasks } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/tasks/all")({
	server: defineAppApiRoute({
		schema: appTaskQuerySchema,
		handler: async ({ data, subject }) => queryAppApprovalTasks(subject, data),
	}),
});
