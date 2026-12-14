/**
 * 客户端用户关系查询测试：上级 id 映射与按角色取用户集合
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockRows, mockChain } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
		offset: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
		leftJoin: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});
	return {
		mockRows: rows,
		mockChain: chain,
		mockDb: {
			select: vi.fn(() => chain),
			$count: vi.fn(() => Promise.resolve(0)),
		},
	};
});
vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock("#/services/captcha/captcha.server", () => ({
	verifyCaptchaForUser: vi.fn(),
}));
vi.mock("#/services/client-auth/client-auth.server", () => ({
	clearClientUserCache: vi.fn(),
}));

import {
	getClientUserLeaderIds,
	listClientUsersByRoleIds,
} from "#/services/client-user/client-user.server";
import { extractSqlText } from "#/test-utils/sql-text";

beforeEach(() => {
	vi.clearAllMocks();
	mockRows.mockResolvedValue([]);
});

describe("getClientUserLeaderIds", () => {
	it("空 id 列表直接返回空对象且不查库", async () => {
		expect(await getClientUserLeaderIds([])).toEqual({});
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("返回 id → 上级 id 的映射", async () => {
		mockRows.mockResolvedValue([
			{ id: "u-1", leaderUserId: "u-9" },
			{ id: "u-2", leaderUserId: null },
		]);

		expect(await getClientUserLeaderIds(["u-1", "u-2"])).toEqual({
			"u-1": "u-9",
			"u-2": null,
		});
	});

	it("无上级的用户映射为 null 而非缺失", async () => {
		mockRows.mockResolvedValue([{ id: "u-3", leaderUserId: null }]);

		const result = await getClientUserLeaderIds(["u-3"]);

		expect(Object.hasOwn(result, "u-3")).toBe(true);
		expect(result["u-3"]).toBeNull();
	});

	it("查询未命中时返回空对象", async () => {
		mockRows.mockResolvedValue([]);

		expect(await getClientUserLeaderIds(["u-ghost"])).toEqual({});
	});

	it("按传入 id 列表过滤（in 条件进 where）", async () => {
		mockRows.mockResolvedValue([]);

		await getClientUserLeaderIds(["u-1", "u-2"]);

		const where = extractSqlText(mockChain.where.mock.calls[0]?.[0]);
		expect(where).toContain("id");
		expect(where).toContain("u-1");
		expect(where).toContain("u-2");
	});
});

describe("listClientUsersByRoleIds", () => {
	it("空角色列表直接返回空数组且不查库", async () => {
		expect(await listClientUsersByRoleIds([])).toEqual([]);
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("返回命中的用户 id 列表", async () => {
		mockRows.mockResolvedValue([{ id: "u-1" }, { id: "u-2" }]);

		expect(await listClientUsersByRoleIds(["cr-1"])).toEqual(["u-1", "u-2"]);
	});

	it("无命中用户时返回空数组", async () => {
		mockRows.mockResolvedValue([]);

		expect(await listClientUsersByRoleIds(["cr-none"])).toEqual([]);
	});

	it("只取在用用户：软删除与禁用条件进 where，角色用 jsonb 包含判据", async () => {
		mockRows.mockResolvedValue([]);

		await listClientUsersByRoleIds(["cr-1", "cr-2"]);

		const where = extractSqlText(mockChain.where.mock.calls[0]?.[0]);
		expect(where).toContain("deleted_at");
		expect(where).toContain("is null");
		expect(where).toContain("status");
		expect(where).toContain("active");
		expect(where).toContain("client_role_ids");
		expect(where).toContain("@>");
		expect(where).toContain(JSON.stringify(["cr-1"]));
		expect(where).toContain(JSON.stringify(["cr-2"]));
	});
});
