/**
 * 开放 API（应用令牌）：撤回单据（不校验调用方归属）
 * POST /api/app/approval/instances/withdraw
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceWithdrawSchema } from "#/services/approval/approval-open.schemas";
import { withdrawApprovalForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances/withdraw")({
	server: defineAppApiRoute({
		schema: instanceWithdrawSchema,
		handler: async ({ data, subject }) => withdrawApprovalForApp(subject, data),
	}),
});
