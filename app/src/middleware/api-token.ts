/**
 * 开放 API 鉴权：Authorization: Bearer <access_token> → 调用主体
 *
 * 令牌类型由路由显式声明（allow），与 /api/user、/api/app 命名空间契约一致；
 * 类型不符按 403 拒绝，业务层不再自行判断。
 */

import { createMiddleware } from "@tanstack/react-start";
import { getRequestHeader } from "@tanstack/react-start/server";
import {
	openApiEndpoint,
	recordOpenApiRequest,
} from "#/middleware/open-api-observability";
import { touchLastUsedAt } from "#/services/api-client/api-client.server";
import {
	type ApiSubject,
	resolveApiSubject,
} from "#/services/api-client/api-client.tokens.server";
import { apiFail } from "#/services/api-client/api-response.server";
import { jwt } from "#/shared-services/jwt";
import { runWithRequestContext } from "#/shared-services/request-context";

/** 注入到路由 context 的调用主体 */
export interface ApiSubjectContext {
	apiSubject: ApiSubject;
}

/** 读取 Bearer 令牌 */
export function readBearerToken(
	authorization: string | undefined,
): string | null {
	if (!authorization) return null;
	if (!authorization.startsWith("Bearer ")) return null;
	const token = authorization.slice(7).trim();
	return token.length > 0 ? token : null;
}

/** 令牌类型对应的拒绝文案 */
const KIND_MESSAGES = {
	user: "该接口仅支持用户令牌",
	application: "该接口仅支持应用令牌",
} as const;

/**
 * 开放 API 鉴权中间件
 * @param options.allow 该端点接受的令牌类型（both 用于 /api/oauth/me 这类双类型端点）
 */
export function apiTokenRouteGuard(options: {
	allow: "user" | "application" | "both";
}) {
	return createMiddleware().server(async ({ next }) => {
		const endpoint = openApiEndpoint();
		const startedAt = Date.now();
		const reject = (
			code: Parameters<typeof apiFail>[0],
			message?: string,
			clientType: "user" | "application" | "none" = "none",
		): Response => {
			recordOpenApiRequest({
				endpoint,
				clientType,
				ok: false,
				durationMs: Date.now() - startedAt,
			});
			return apiFail(code, message ? { message } : {});
		};

		const token = readBearerToken(getRequestHeader("authorization"));
		if (!token) return reject("UNAUTHORIZED");

		const payload = await jwt.verifyApiToken(token);
		if (!payload) return reject("TOKEN_INVALID");

		const resolved = await resolveApiSubject(payload);
		if (!resolved.ok) {
			return reject(resolved.code, undefined, payload.clientType);
		}
		if (payload.clientType !== options.allow && options.allow !== "both") {
			return reject(
				"TOKEN_KIND_NOT_ALLOWED",
				KIND_MESSAGES[options.allow],
				payload.clientType,
			);
		}

		const subject = resolved.subject;
		// 审计与日志的操作者身份：用户令牌记本人，应用令牌记应用（不冒充真人）
		const operator =
			subject.clientType === "user"
				? {
						id: subject.userId ?? null,
						username: subject.username ?? null,
						email: null,
						type: "client" as const,
					}
				: {
						id: null,
						username: `应用令牌 ${subject.appName}`,
						email: null,
						type: "system" as const,
					};

		// 最近使用时间不阻塞响应：失败不影响鉴权结果
		void touchLastUsedAt(subject.appId).catch(() => undefined);

		try {
			const result = await runWithRequestContext({ operator }, () =>
				next({ context: { apiSubject: subject } }),
			);
			return result;
		} catch (err) {
			recordOpenApiRequest({
				endpoint,
				clientType: subject.clientType,
				ok: false,
				durationMs: Date.now() - startedAt,
			});
			throw err;
		}
	});
}
