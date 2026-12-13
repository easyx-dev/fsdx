/**
 * 开放 API（用户令牌）：我发起的与我待审批的单据
 * POST /api/user/approval/instances/query
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineUserApiRoute } from "#/client/routes/api/-mods/open-api";
import { userInstanceQuerySchema } from "#/services/approval/approval-open.schemas";
import { queryUserApprovalInstances } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/user/approval/instances/query")({
	server: defineUserApiRoute({
		schema: userInstanceQuerySchema,
		handler: async ({ subject }) => queryUserApprovalInstances(subject),
	}),
});
