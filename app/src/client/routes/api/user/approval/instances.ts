/**
 * 开放 API（用户令牌）：创建审批实例（发起人固定为令牌用户）
 * POST /api/user/approval/instances
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { userInstanceCreateSchema } from "#/services/approval/approval-open.schemas";
import { createUserApprovalInstance } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/instances")({
	server: defineUserApiRoute({
		schema: userInstanceCreateSchema,
		handler: async ({ data, subject, request }) =>
			createUserApprovalInstance(
				subject,
				data,
				request.headers.get("idempotency-key") ?? undefined,
			),
	}),
});
