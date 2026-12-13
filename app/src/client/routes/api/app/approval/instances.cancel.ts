/**
 * 开放 API（应用令牌）：强制终止在途单据
 * POST /api/app/approval/instances/cancel
 */

import { createFileRoute } from "@tanstack/react-router";
import { defineAppApiRoute } from "#/client/routes/api/-mods/open-api";
import { instanceCancelSchema } from "#/services/approval/approval-open.schemas";
import { cancelApprovalForApp } from "#/services/approval/approval-open.server";

export const Route = createFileRoute("/api/app/approval/instances/cancel")({
	server: defineAppApiRoute({
		schema: instanceCancelSchema,
		handler: async ({ data, subject }) => cancelApprovalForApp(subject, data),
	}),
});
