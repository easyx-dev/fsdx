/**
 * 开放 API（应用令牌）：恢复已挂起的单据
 * POST /api/app/approval/instances/resume
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceDetailSchema } from "#/services/approval/approval-open.schemas";
import { resumeApprovalForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances/resume")({
	server: defineAppApiRoute({
		schema: instanceDetailSchema,
		handler: async ({ data, subject }) => resumeApprovalForApp(subject, data),
	}),
});
