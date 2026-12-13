/**
 * 开放 API（用户令牌）：撤回本人发起的单据
 * POST /api/user/approval/instances/withdraw
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceWithdrawSchema } from "#/services/approval/approval-open.schemas";
import { withdrawApprovalForUser } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/instances/withdraw")({
	server: defineUserApiRoute({
		schema: instanceWithdrawSchema,
		handler: async ({ data, subject }) =>
			withdrawApprovalForUser(subject, data),
	}),
});
