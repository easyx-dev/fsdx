/**
 * 开放 API：当前令牌自检（令牌类型、应用、绑定用户与生效权限码）
 * GET /api/oauth/me
 */

import { createFileRoute } from "@tanstack/react-router";
import {
	type ApiSubjectContext,
	apiTokenRouteGuard,
} from "#/middleware/api-token";
import { openApiObservability } from "#/middleware/open-api-observability";
import { apiOk } from "#/services/api-client/api-response.server";

export const Route = createFileRoute("/api/oauth/me")({
	server: {
		middleware: [openApiObservability, apiTokenRouteGuard({ allow: "both" })],
		handlers: {
			GET: async (ctx: { context: unknown }) => {
				// 中间件注入 apiSubject；框架上下文类型不含它，按注入契约收口
				const { apiSubject } = ctx.context as ApiSubjectContext;
				return apiOk({
					app: { id: apiSubject.appId, name: apiSubject.appName },
					client_type: apiSubject.clientType,
					user: apiSubject.userId
						? { id: apiSubject.userId, username: apiSubject.username ?? null }
						: null,
					permissions: apiSubject.rolePermissions,
				});
			},
		},
	},
});
