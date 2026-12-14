/**
 * 客户端用户列表测试：页头筛选条件进 where、排序白名单与兜底、分页结构
 *
 * 条件断言经 `extractSqlText` 展开 drizzle SQL 对象（列名与绑定值都可能命中）。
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
			// executePaginatedQuery 的计数查询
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

import { getClientUserList } from "#/services/client-user/client-user.server";
import { extractSqlText } from "#/test-utils/sql-text";

/** 列表查询的 where 条件（第一次 where 调用即列表本身，其后为角色 / 部门批量解析） */
function listWhereText(): string {
	return extractSqlText(mockChain.where.mock.calls[0]?.[0]);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockRows.mockResolvedValue([]);
});

describe("getClientUserList 筛选条件", () => {
	it("无筛选时 where 不含页头筛选条件（负向对照）", async () => {
		await getClientUserList({});

		const where = listWhereText();
		expect(where).toContain("deleted_at");
		expect(where).not.toContain("disabled");
		expect(where).not.toContain("email_verified");
		expect(where).not.toContain("client_role_ids");
	});

	it("账号状态进 where", async () => {
		await getClientUserList({ status: "disabled" });

		expect(listWhereText()).toContain("disabled");
	});

	it("邮箱验证进 where", async () => {
		await getClientUserList({ emailVerified: false });

		const where = listWhereText();
		expect(where).toContain("email_verified");
	});

	it("角色多选按 jsonb 包含命中任一角色", async () => {
		await getClientUserList({ roleIds: ["r-1", "r-2"] });

		const where = listWhereText();
		expect(where).toContain("client_role_ids");
		expect(where).toContain("@>");
		expect(where).toContain("r-1");
		expect(where).toContain("r-2");
	});

	it("角色传空数组不生成角色条件", async () => {
		await getClientUserList({ roleIds: [] });

		expect(listWhereText()).not.toContain("client_role_ids");
	});
});

describe("getClientUserList 排序", () => {
	it("按最后登录排序生效", async () => {
		await getClientUserList({ sortField: "lastLoginAt", sortOrder: "ascend" });

		expect(extractSqlText(mockChain.orderBy.mock.calls[0]?.[0])).toContain(
			"last_login_at",
		);
	});

	it("白名单外的字段回退默认排序（创建时间）", async () => {
		await getClientUserList({ sortField: "orgName", sortOrder: "ascend" });

		expect(extractSqlText(mockChain.orderBy.mock.calls[0]?.[0])).toContain(
			"created_at",
		);
	});
});

describe("getClientUserList 分页结构", () => {
	it("返回标准分页结构", async () => {
		const result = await getClientUserList({ page: 2, pageSize: 50 });

		expect(result).toEqual({ records: [], total: 0, page: 2, pageSize: 50 });
	});
});
