/**
 * 开放 API（应用令牌）：挂起单据
 * POST /api/app/approval/instances/suspend
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceSuspendSchema } from "#/services/approval/approval-open.schemas";
import { suspendApprovalForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances/suspend")({
	server: defineAppApiRoute({
		schema: instanceSuspendSchema,
		handler: async ({ data, subject }) => suspendApprovalForApp(subject, data),
	}),
});
