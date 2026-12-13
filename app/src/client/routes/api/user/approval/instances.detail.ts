/**
 * 开放 API（用户令牌）：单据详情（本人可见范围）
 * POST /api/user/approval/instances/detail
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceDetailSchema } from "#/services/approval/approval-open.schemas";
import { getApprovalInstanceForUser } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/instances/detail")({
	server: defineUserApiRoute({
		schema: instanceDetailSchema,
		handler: async ({ data, subject }) =>
			getApprovalInstanceForUser(subject, data),
	}),
});
