/**
 * 数据权限解析与残留清理测试
 *
 * 覆盖：root / 无角色 fail-closed / 表单级覆盖优先 / 多角色合并 / 缓存命中，
 * 以及删部门、删角色时的引用清理与保存校验。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockRows, mockTx, mockTxRows } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});

	const txRows = vi.fn().mockResolvedValue([]);
	const txChain: any = {
		from: vi.fn(() => txChain),
		innerJoin: vi.fn(() => txChain),
		where: vi.fn(() => txChain),
	};
	Object.defineProperty(txChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			txRows().then(onFulfilled),
	});

	const tx = {
		select: vi.fn(() => txChain),
		update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
		delete: vi.fn(() => ({ where: vi.fn() })),
		insert: vi.fn(() => ({ values: vi.fn() })),
	};

	return {
		mockRows: rows,
		mockTxRows: txRows,
		mockTx: tx,
		mockDb: {
			select: vi.fn(() => chain),
			transaction: vi.fn(async (callback: (executor: unknown) => unknown) =>
				callback(tx),
			),
		},
	};
});
vi.mock("#/db/index", () => ({ db: mockDb }));

import type { FormSchema } from "@fsdx/form-engine/schema";
import {
	clearFormDataScopeCache,
	removeDeptFromDataScopes,
	removeRolePermissions,
	resolveDataScope,
	saveDataPermissions,
} from "#/services/form-engine/form-permission.server";

const schema: FormSchema = {
	version: 1,
	titleFieldKey: "title",
	ownerFieldKey: "applicant",
	fields: [{ key: "title", type: "text", label: "标题" }],
};

function args(
	overrides: {
		userId?: string;
		roleIds?: string[];
		isRoot?: boolean;
		primaryDeptId?: string;
		deptIds?: string[];
	} = {},
) {
	return {
		definitionId: "form-1",
		schema,
		actor: {
			userId: overrides.userId ?? "u-me",
			roleIds: overrides.roleIds ?? ["r-1"],
			isRoot: overrides.isRoot,
			primaryDeptId: overrides.primaryDeptId,
			deptIds: overrides.deptIds,
		},
	};
}

describe("resolveDataScope", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await clearFormDataScopeCache();
	});

	it("root 用户直接拿到 all，不查库", async () => {
		const result = await resolveDataScope(args({ isRoot: true }));

		expect(result).toEqual({ kind: "all" });
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("无角色时 fail-closed", async () => {
		const result = await resolveDataScope(args({ roleIds: [] }));

		expect(result).toEqual({ kind: "anyOf", clauses: [] });
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("表单级覆盖优先于角色默认（all 直接放行）", async () => {
		mockRows.mockResolvedValueOnce([{ scope: "all", customDeptIds: null }]);

		const result = await resolveDataScope(args());

		expect(result).toEqual({ kind: "all" });
		// 命中覆盖后不再查角色默认
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("表单级 self 同时覆盖本人提交与负责人字段", async () => {
		mockRows.mockResolvedValueOnce([{ scope: "self", customDeptIds: null }]);

		const result = await resolveDataScope(args());

		expect(result).toEqual({
			kind: "anyOf",
			clauses: [
				{ kind: "submitter", userId: "u-me" },
				{ kind: "ownerField", fieldKey: "applicant", userId: "u-me" },
			],
		});
	});

	it("无表单级配置时退回角色默认，多角色取最宽松", async () => {
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{ dataScope: { scope: "custom_depts", deptIds: ["d-1"] } },
				{ dataScope: { scope: "all" } },
			]);

		const result = await resolveDataScope(args());

		expect(result).toEqual({ kind: "all" });
	});

	it("多个自定义部门角色合并为部门并集", async () => {
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{ dataScope: { scope: "custom_depts", deptIds: ["d-1"] } },
				{ dataScope: { scope: "custom_depts", deptIds: ["d-2", "d-1"] } },
			]);

		const result = await resolveDataScope(args());

		expect(result).toEqual({
			kind: "anyOf",
			clauses: [{ kind: "submitterDept", deptIds: ["d-1", "d-2"] }],
		});
	});

	it("已删角色的残留配置不参与合并，收窄到未删角色的范围", async () => {
		// join 未删角色后，已删角色的覆盖行被 SQL 过滤，只剩未删角色的默认范围
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{ dataScope: { scope: "custom_depts", deptIds: ["d-9"] } },
			]);

		const result = await resolveDataScope(args());

		expect(result).toEqual({
			kind: "anyOf",
			clauses: [{ kind: "submitterDept", deptIds: ["d-9"] }],
		});
	});

	it("角色无任何数据范围配置时按默认 all 处理（未配置即不限制）", async () => {
		// 软删角色的配置被 SQL 过滤后不返回，等价于「未配置」
		mockRows.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

		const result = await resolveDataScope(args());

		expect(result).toEqual({ kind: "all" });
	});

	it("相同用户与表单命中缓存，不重复查库", async () => {
		mockRows.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

		await resolveDataScope(args());
		const selectCalls = mockDb.select.mock.calls.length;
		await resolveDataScope(args());

		expect(mockDb.select).toHaveBeenCalledTimes(selectCalls);
	});

	it("清缓存后重新解析", async () => {
		mockRows.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
		await resolveDataScope(args());
		const selectCalls = mockDb.select.mock.calls.length;

		await clearFormDataScopeCache();
		mockRows.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
		await resolveDataScope(args());

		expect(mockDb.select.mock.calls.length).toBeGreaterThan(selectCalls);
	});
});

describe("saveDataPermissions", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await clearFormDataScopeCache();
	});

	it("custom_depts 引用已删除部门时拒绝保存", async () => {
		mockRows.mockResolvedValueOnce([
			{
				id: "d-1",
				orgId: "o-1",
				code: "D1",
				name: "研发部",
				parentId: null,
				path: "/d1/",
				sortOrder: 0,
				leaderUserId: null,
				description: null,
				createdAt: new Date("2026-01-01T00:00:00Z"),
				updatedAt: new Date("2026-01-01T00:00:00Z"),
			},
		]);

		await expect(
			saveDataPermissions({
				definitionId: "form-1",
				items: [
					{
						roleId: "r-1",
						scope: "custom_depts",
						customDeptIds: ["d-1", "d-deleted"],
					},
				],
			}),
		).rejects.toThrow("存在无效或已删除的部门");
	});

	it("不引用部门时不校验，直接保存", async () => {
		await saveDataPermissions({
			definitionId: "form-1",
			items: [{ roleId: "r-1", scope: "self" }],
		});

		expect(mockDb.select).not.toHaveBeenCalled();
		expect(mockDb.transaction).toHaveBeenCalled();
	});
});

describe("removeDeptFromDataScopes", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		await clearFormDataScopeCache();
	});

	it("同时清理角色默认范围与表单级覆盖", async () => {
		mockTxRows
			.mockResolvedValueOnce([
				{
					id: "r-1",
					dataScope: { scope: "custom_depts", deptIds: ["d-1", "d-2"] },
				},
			])
			.mockResolvedValueOnce([{ id: "o-1", customDeptIds: ["d-1"] }]);

		const result = await removeDeptFromDataScopes("d-1");

		expect(result).toEqual({ roleRules: 1, overrides: 1 });
		expect(mockTx.update).toHaveBeenCalledTimes(2);
	});

	it("无引用时不做写入", async () => {
		mockTxRows.mockResolvedValueOnce([]).mockResolvedValueOnce([]);

		const result = await removeDeptFromDataScopes("d-1");

		expect(result).toEqual({ roleRules: 0, overrides: 0 });
		expect(mockTx.update).not.toHaveBeenCalled();
	});
});

describe("removeRolePermissions", () => {
	beforeEach(() => vi.clearAllMocks());

	it("删除角色的字段级与数据权限行", async () => {
		await removeRolePermissions("r-1");

		expect(mockTx.delete).toHaveBeenCalledTimes(2);
	});
});
