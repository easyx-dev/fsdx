/**
 * 管理员列表测试：页头筛选条件进 where、排序白名单与兜底、分页结构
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
		returning: vi.fn(() => Promise.resolve([])),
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
vi.mock("#/db/index", () => ({ db: mockDb }));
vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock("#/services/captcha/captcha.server", () => ({
	verifyCaptchaForUser: vi.fn(),
}));
vi.mock("#/services/admin-auth/admin-auth.server", () => ({
	clearAdminUserCache: vi.fn(),
}));
vi.mock("#/shared-services/operation-log/operation-log.server", () => ({
	logOperation: vi.fn(),
}));

import { getAdminUserList } from "#/services/admin-user/admin-user.server";
import { extractSqlText } from "#/test-utils/sql-text";

/** 列表查询的 where 条件（第一次 where 调用即列表本身，其后为角色名批量解析） */
function listWhereText(): string {
	return extractSqlText(mockChain.where.mock.calls[0]?.[0]);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockRows.mockResolvedValue([]);
});

describe("getAdminUserList 筛选条件", () => {
	it("无筛选时 where 不含页头筛选条件（负向对照）", async () => {
		await getAdminUserList({});

		const where = listWhereText();
		expect(where).toContain("deleted_at");
		expect(where).not.toContain("disabled");
		expect(where).not.toContain("admin_role_ids");
	});

	it("账号状态进 where", async () => {
		await getAdminUserList({ status: "disabled" });

		expect(listWhereText()).toContain("disabled");
	});

	it("角色多选按 jsonb 包含命中任一角色", async () => {
		await getAdminUserList({ roleIds: ["r-1", "r-2"] });

		const where = listWhereText();
		expect(where).toContain("admin_role_ids");
		expect(where).toContain("@>");
		expect(where).toContain("r-1");
		expect(where).toContain("r-2");
	});

	it("角色传空数组不生成角色条件", async () => {
		await getAdminUserList({ roleIds: [] });

		expect(listWhereText()).not.toContain("admin_role_ids");
	});
});

describe("getAdminUserList 排序", () => {
	it("按账号状态排序生效", async () => {
		await getAdminUserList({ sortField: "status", sortOrder: "ascend" });

		const orderBy = extractSqlText(mockChain.orderBy.mock.calls[0]?.[0]);
		expect(orderBy).toContain("status");
		// 排除「回退默认排序」碰巧通过
		expect(orderBy).not.toContain("created_at");
	});

	it("白名单外的字段回退默认排序（创建时间）", async () => {
		await getAdminUserList({ sortField: "roleNames", sortOrder: "ascend" });

		expect(extractSqlText(mockChain.orderBy.mock.calls[0]?.[0])).toContain(
			"created_at",
		);
	});
});

describe("getAdminUserList 分页结构", () => {
	it("返回标准分页结构", async () => {
		const result = await getAdminUserList({ page: 2, pageSize: 50 });

		expect(result).toEqual({ records: [], total: 0, page: 2, pageSize: 50 });
	});
});
