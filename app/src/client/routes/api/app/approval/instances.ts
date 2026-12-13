/**
 * 开放 API（应用令牌）：创建审批实例（必须指定提交人）
 * POST /api/app/approval/instances
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { appInstanceCreateSchema } from "#/services/approval/approval-open.schemas";
import { createAppApprovalInstance } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances")({
	server: defineAppApiRoute({
		schema: appInstanceCreateSchema,
		handler: async ({ data, subject, request }) =>
			createAppApprovalInstance(
				subject,
				data,
				request.headers.get("idempotency-key") ?? undefined,
			),
	}),
});
