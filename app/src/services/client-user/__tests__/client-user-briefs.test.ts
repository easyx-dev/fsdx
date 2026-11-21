/**
 * 客户端用户资料批量解析测试：字段投影、无权限时不返回联系方式、已注销仍可解析
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockRows } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
		offset: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});
	return {
		mockRows: rows,
		mockDb: { select: vi.fn(() => chain) },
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

import { getClientUserBriefs } from "#/services/client-user/client-user.server";

const row = {
	id: "u-1",
	username: "alice",
	email: "alice@test.com",
	status: "active",
	deletedAt: null,
	createdAt: new Date("2026-01-01T00:00:00Z"),
	lastLoginAt: new Date("2026-02-01T00:00:00Z"),
};

beforeEach(() => {
	vi.clearAllMocks();
});

describe("getClientUserBriefs", () => {
	it("空 id 列表直接返回空对象且不查库", async () => {
		const result = await getClientUserBriefs([]);
		expect(result).toEqual({});
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("默认不返回联系方式（邮箱置 null）", async () => {
		mockRows.mockResolvedValue([row]);

		const result = await getClientUserBriefs(["u-1"]);

		expect(result["u-1"]).toEqual({
			id: "u-1",
			username: "alice",
			email: null,
			status: "active",
			isDeleted: false,
			createdAt: row.createdAt,
			lastLoginAt: row.lastLoginAt,
		});
	});

	it("revealContact 为 true 时返回邮箱", async () => {
		mockRows.mockResolvedValue([row]);

		const result = await getClientUserBriefs(["u-1"], { revealContact: true });

		expect(result["u-1"].email).toBe("alice@test.com");
	});

	it("已软删除的用户仍返回资料并标记 isDeleted", async () => {
		mockRows.mockResolvedValue([
			{ ...row, id: "u-2", username: "bob", deletedAt: new Date() },
		]);

		const result = await getClientUserBriefs(["u-2"]);

		expect(result["u-2"].username).toBe("bob");
		expect(result["u-2"].isDeleted).toBe(true);
	});

	it("查不到的用户不出现在结果中（调用方回退短 id）", async () => {
		mockRows.mockResolvedValue([row]);

		const result = await getClientUserBriefs(["u-1", "missing"]);

		expect(Object.keys(result)).toEqual(["u-1"]);
	});

	it("lastLoginAt 为空时保持 null", async () => {
		mockRows.mockResolvedValue([{ ...row, lastLoginAt: null }]);

		const result = await getClientUserBriefs(["u-1"]);

		expect(result["u-1"].lastLoginAt).toBeNull();
	});
});
