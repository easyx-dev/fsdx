/**
 * 开放 API（应用令牌）：全量单据列表
 * POST /api/app/approval/instances/query
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { appInstanceQuerySchema } from "#/services/approval/approval-open.schemas";
import { queryAppApprovalInstances } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances/query")({
	server: defineAppApiRoute({
		schema: appInstanceQuerySchema,
		handler: async ({ data, subject }) =>
			queryAppApprovalInstances(subject, data),
	}),
});
