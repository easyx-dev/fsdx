/**
 * 开放 API（应用令牌）：代办任意审批任务
 * POST /api/app/approval/tasks/action
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { taskActionSchema } from "#/services/approval/approval-open.schemas";
import { actApprovalTaskForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/tasks/action")({
	server: defineAppApiRoute({
		schema: taskActionSchema,
		handler: async ({ data, subject }) => actApprovalTaskForApp(subject, data),
	}),
});
