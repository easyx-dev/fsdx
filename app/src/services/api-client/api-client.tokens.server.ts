/**
 * 开放 API 令牌：client credentials 换取 access_token，以及令牌 → 调用主体解析
 *
 * 双轨：用户令牌携带绑定用户身份、权限实时取该用户角色；应用令牌无用户身份、权限等价系统管理员。
 * 每次请求都重查应用（令牌可被停用即失效），用户身份复用 client-auth 的鉴权上下文缓存。
 */

import type { ClientType } from "#/db/schema";
import { getClientUserForAuth } from "#/services/client-auth/client-auth.server";
import {
	API_TOKEN_TTL_SECONDS,
	type ApiTokenPayload,
	jwt,
} from "#/shared-services/jwt";
import {
	getApiClientById,
	touchLastUsedAt,
	verifyClientCredentials,
} from "./api-client.server";

/** 开放 API 调用主体 */
export interface ApiSubject {
	/** 发放令牌的应用 id */
	appId: string;
	appName: string;
	clientType: ClientType;
	/** 用户令牌的身份；应用令牌为空 */
	userId?: string;
	username?: string;
	/** 生效权限码：用户令牌取角色并集，应用令牌为 ["**"] */
	rolePermissions: string[];
}

/** 换取令牌结果 */
export type IssueTokenResult =
	| { ok: true; accessToken: string; expiresIn: number; clientType: ClientType }
	| {
			ok: false;
			code: "INVALID_CREDENTIALS" | "APP_DISABLED" | "USER_DISABLED";
	  };

/** 解析令牌结果 */
export type ResolveSubjectResult =
	| { ok: true; subject: ApiSubject }
	| { ok: false; code: "APP_DISABLED" | "USER_DISABLED" | "TOKEN_INVALID" };

/** 应用令牌的权限：等价系统管理员 */
const APPLICATION_PERMISSIONS = ["**"];

/**
 * client_id + client_secret 换取 access_token
 * 用户令牌必须能解析到启用状态的绑定用户，否则拒绝签发
 */
export async function issueAccessToken(input: {
	clientId: string;
	clientSecret: string;
}): Promise<IssueTokenResult> {
	const row = await verifyClientCredentials(input.clientId, input.clientSecret);
	if (!row) return { ok: false, code: "INVALID_CREDENTIALS" };

	const payload: Omit<ApiTokenPayload, "aud"> = {
		appId: row.id,
		clientType: row.clientType,
	};
	if (row.clientType === "user") {
		if (!row.clientUserId) return { ok: false, code: "APP_DISABLED" };
		const user = await getClientUserForAuth(row.clientUserId);
		if (!user.success) return { ok: false, code: "USER_DISABLED" };
		payload.userId = user.id;
		payload.username = user.username;
	}

	const accessToken = await jwt.signApiToken(payload);
	await touchLastUsedAt(row.id);
	return {
		ok: true,
		accessToken,
		expiresIn: API_TOKEN_TTL_SECONDS,
		clientType: row.clientType,
	};
}

/**
 * 令牌 → 调用主体
 * 应用停用/软删、令牌类型与应用不符、绑定用户停用都视为不可用
 */
export async function resolveApiSubject(
	payload: ApiTokenPayload,
): Promise<ResolveSubjectResult> {
	const row = await getApiClientById(payload.appId);
	if (!row || row.deletedAt || !row.isEnabled) {
		return { ok: false, code: "APP_DISABLED" };
	}
	if (row.clientType !== payload.clientType) {
		return { ok: false, code: "TOKEN_INVALID" };
	}

	if (row.clientType === "application") {
		return {
			ok: true,
			subject: {
				appId: row.id,
				appName: row.name,
				clientType: "application",
				rolePermissions: APPLICATION_PERMISSIONS,
			},
		};
	}

	// 用户令牌：令牌里的身份必须仍是该应用的绑定用户，且账号可用
	if (!row.clientUserId || payload.userId !== row.clientUserId) {
		return { ok: false, code: "TOKEN_INVALID" };
	}
	const user = await getClientUserForAuth(row.clientUserId);
	if (!user.success) return { ok: false, code: "USER_DISABLED" };
	return {
		ok: true,
		subject: {
			appId: row.id,
			appName: row.name,
			clientType: "user",
			userId: user.id,
			username: user.username,
			rolePermissions: user.rolePermissions,
		},
	};
}
