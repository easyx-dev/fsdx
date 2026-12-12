/**
 * 令牌签发与主体解析：双轨身份、停用即失效、应用令牌等价管理员
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockSign, mockVerifyCredentials, mockGetById, mockTouch, mockGetUser } =
	vi.hoisted(() => ({
		mockSign: vi.fn(async () => "signed-token"),
		mockVerifyCredentials: vi.fn(),
		mockGetById: vi.fn(),
		mockTouch: vi.fn(async () => undefined),
		mockGetUser: vi.fn(),
	}));

vi.mock("#/shared-services/jwt", () => ({
	jwt: { signApiToken: mockSign },
	API_TOKEN_TTL_SECONDS: 7200,
}));
vi.mock("#/services/api-client/api-client.server", () => ({
	verifyClientCredentials: mockVerifyCredentials,
	getApiClientById: mockGetById,
	touchLastUsedAt: mockTouch,
}));
vi.mock("#/services/client-auth/client-auth.server", () => ({
	getClientUserForAuth: mockGetUser,
}));

import {
	issueAccessToken,
	resolveApiSubject,
} from "#/services/api-client/api-client.tokens.server";

/** 凭证行 */
function row(overrides: Record<string, unknown> = {}) {
	return {
		id: "app-1",
		name: "合同系统",
		clientId: "apc_1",
		clientSecret: "acs_1",
		clientType: "user",
		clientUserId: "u-1",
		isEnabled: true,
		deletedAt: null,
		...overrides,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("issueAccessToken", () => {
	it("凭证无效不签发", async () => {
		mockVerifyCredentials.mockResolvedValue(null);
		expect(
			await issueAccessToken({ clientId: "a", clientSecret: "b" }),
		).toEqual({ ok: false, code: "INVALID_CREDENTIALS" });
		expect(mockSign).not.toHaveBeenCalled();
	});

	it("用户令牌签发时带上绑定用户身份", async () => {
		mockVerifyCredentials.mockResolvedValue(row());
		mockGetUser.mockResolvedValue({
			success: true,
			id: "u-1",
			username: "alice",
			rolePermissions: [],
		});

		const result = await issueAccessToken({ clientId: "a", clientSecret: "b" });

		expect(result).toEqual({
			ok: true,
			accessToken: "signed-token",
			expiresIn: 7200,
			clientType: "user",
		});
		expect(mockSign).toHaveBeenCalledWith({
			appId: "app-1",
			clientType: "user",
			userId: "u-1",
			username: "alice",
		});
		expect(mockTouch).toHaveBeenCalledWith("app-1");
	});

	it("绑定用户停用时不签发", async () => {
		mockVerifyCredentials.mockResolvedValue(row());
		mockGetUser.mockResolvedValue({ success: false, reason: "disabled" });
		expect(
			await issueAccessToken({ clientId: "a", clientSecret: "b" }),
		).toEqual({ ok: false, code: "USER_DISABLED" });
	});

	it("用户令牌缺所有者视为应用不可用", async () => {
		mockVerifyCredentials.mockResolvedValue(row({ clientUserId: null }));
		expect(
			await issueAccessToken({ clientId: "a", clientSecret: "b" }),
		).toEqual({ ok: false, code: "APP_DISABLED" });
	});

	it("应用令牌不携带用户", async () => {
		mockVerifyCredentials.mockResolvedValue(
			row({ clientType: "application", clientUserId: null }),
		);
		await issueAccessToken({ clientId: "a", clientSecret: "b" });
		expect(mockSign).toHaveBeenCalledWith({
			appId: "app-1",
			clientType: "application",
		});
		expect(mockGetUser).not.toHaveBeenCalled();
	});
});

describe("resolveApiSubject", () => {
	const payload = {
		aud: "fsdx-api" as const,
		appId: "app-1",
		clientType: "user" as const,
		userId: "u-1",
		username: "alice",
	};

	it("应用不存在 / 停用 / 软删一律拒绝", async () => {
		mockGetById.mockResolvedValue(null);
		expect(await resolveApiSubject(payload)).toEqual({
			ok: false,
			code: "APP_DISABLED",
		});

		mockGetById.mockResolvedValue(row({ isEnabled: false }));
		expect(await resolveApiSubject(payload)).toEqual({
			ok: false,
			code: "APP_DISABLED",
		});

		mockGetById.mockResolvedValue(row({ deletedAt: new Date() }));
		expect(await resolveApiSubject(payload)).toEqual({
			ok: false,
			code: "APP_DISABLED",
		});
	});

	it("令牌类型与应用不符视为无效令牌", async () => {
		mockGetById.mockResolvedValue(row({ clientType: "application" }));
		expect(await resolveApiSubject(payload)).toEqual({
			ok: false,
			code: "TOKEN_INVALID",
		});
	});

	it("令牌身份不是应用绑定用户视为无效令牌", async () => {
		mockGetById.mockResolvedValue(row());
		expect(await resolveApiSubject({ ...payload, userId: "u-other" })).toEqual({
			ok: false,
			code: "TOKEN_INVALID",
		});
	});

	it("用户停用时拒绝", async () => {
		mockGetById.mockResolvedValue(row());
		mockGetUser.mockResolvedValue({ success: false, reason: "disabled" });
		expect(await resolveApiSubject(payload)).toEqual({
			ok: false,
			code: "USER_DISABLED",
		});
	});

	it("用户令牌返回角色权限", async () => {
		mockGetById.mockResolvedValue(row());
		mockGetUser.mockResolvedValue({
			success: true,
			id: "u-1",
			username: "alice",
			rolePermissions: ["form-engine:manage"],
		});
		const result = await resolveApiSubject(payload);
		expect(result).toEqual({
			ok: true,
			subject: {
				appId: "app-1",
				appName: "合同系统",
				clientType: "user",
				userId: "u-1",
				username: "alice",
				rolePermissions: ["form-engine:manage"],
			},
		});
	});

	it("应用令牌等价系统管理员", async () => {
		mockGetById.mockResolvedValue(
			row({ clientType: "application", clientUserId: null }),
		);
		const result = await resolveApiSubject({
			aud: "fsdx-api",
			appId: "app-1",
			clientType: "application",
		});
		expect(result).toEqual({
			ok: true,
			subject: {
				appId: "app-1",
				appName: "合同系统",
				clientType: "application",
				rolePermissions: ["**"],
			},
		});
	});
});
