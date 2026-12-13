/**
 * 开放 API（应用令牌）：任意单据详情（不限归属）
 * POST /api/app/approval/instances/detail
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceDetailSchema } from "#/services/approval/approval-open.schemas";
import { getApprovalInstanceForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances/detail")({
	server: defineAppApiRoute({
		schema: instanceDetailSchema,
		handler: async ({ data, subject }) =>
			getApprovalInstanceForApp(subject, data),
	}),
});
