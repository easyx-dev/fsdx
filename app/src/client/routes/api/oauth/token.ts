/**
 * 开放 API：client credentials 换取 access_token
 * GET /api/oauth/token
 *
 * 凭证走 Header（Basic 或 X-Client-Id/X-Client-Secret），不进 query，
 * 避免 secret 落进 URL 与代理日志；响应禁止缓存。
 */

import { createFileRoute } from "@tanstack/react-router";
import { getRequestHeader, getRequestIP } from "@tanstack/react-start/server";
import {
	openApiEndpoint,
	openApiObservability,
	recordOpenApiRequest,
} from "#/middleware/open-api-observability";
import {
	clearTokenFailures,
	isTokenAttemptLimited,
	recordTokenFailure,
} from "#/services/api-client/api-client.ratelimit";
import { issueAccessToken } from "#/services/api-client/api-client.tokens.server";
import { apiFail, apiOk } from "#/services/api-client/api-response.server";

/** 从 Header 解析 client 凭证 */
function readCredentials(): { clientId: string; clientSecret: string } | null {
	const authorization = getRequestHeader("authorization");
	if (authorization?.startsWith("Basic ")) {
		try {
			const decoded = Buffer.from(
				authorization.slice(6).trim(),
				"base64",
			).toString("utf8");
			const separator = decoded.indexOf(":");
			if (separator > 0) {
				return {
					clientId: decoded.slice(0, separator),
					clientSecret: decoded.slice(separator + 1),
				};
			}
		} catch {
			return null;
		}
	}
	const clientId = getRequestHeader("x-client-id");
	const clientSecret = getRequestHeader("x-client-secret");
	if (clientId && clientSecret) return { clientId, clientSecret };
	return null;
}

export const Route = createFileRoute("/api/oauth/token")({
	server: {
		middleware: [openApiObservability],
		handlers: {
			GET: async () => {
				const endpoint = openApiEndpoint();
				const startedAt = Date.now();
				const fail = (
					code: Parameters<typeof apiFail>[0],
					clientType: "none" = "none",
				): Response => {
					recordOpenApiRequest({
						endpoint,
						clientType,
						ok: false,
						durationMs: Date.now() - startedAt,
					});
					return apiFail(code, { headers: { "cache-control": "no-store" } });
				};

				const credentials = readCredentials();
				if (!credentials) return fail("INVALID_CREDENTIALS");

				const ip = getRequestIP({ xForwardedFor: true }) ?? "unknown";
				const limitKey = `${credentials.clientId}:${ip}`;
				if (await isTokenAttemptLimited(limitKey)) return fail("RATE_LIMITED");

				const result = await issueAccessToken(credentials);
				if (!result.ok) {
					await recordTokenFailure(limitKey);
					return fail(result.code);
				}
				await clearTokenFailures(limitKey);
				recordOpenApiRequest({
					endpoint,
					clientType: result.clientType,
					ok: true,
					durationMs: Date.now() - startedAt,
				});
				return apiOk(
					{
						access_token: result.accessToken,
						token_type: "Bearer",
						expires_in: result.expiresIn,
					},
					{ headers: { "cache-control": "no-store" } },
				);
			},
		},
	},
});
