/**
 * 客户端角色管理测试：CRUD 操作
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const {
	mockDb,
	mockRows,
	mockTxSet,
	mockOnRoleDeleted,
	mockClearClientUserCache,
	mockAssertClientDeptsExist,
	mockOnRoleDataScopeChanged,
} = vi.hoisted(() => {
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

	const txSet = vi.fn(() => ({ where: vi.fn() }));
	const tx = {
		select: vi.fn(() => chain),
		update: vi.fn(() => ({ set: txSet })),
	};

	return {
		mockRows: rows,
		mockTxSet: txSet,
		mockOnRoleDeleted: vi.fn().mockResolvedValue(undefined),
		mockClearClientUserCache: vi.fn(),
		mockAssertClientDeptsExist: vi.fn().mockResolvedValue(undefined),
		mockOnRoleDataScopeChanged: vi.fn(),
		mockDb: {
			select: vi.fn(() => chain),
			$count: vi.fn(),
			insert: vi.fn(() => ({
				values: vi.fn(() => ({ returning: vi.fn() })),
			})),
			update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
			delete: vi.fn(() => ({ where: vi.fn() })),
			transaction: vi.fn(async (callback: (executor: unknown) => unknown) =>
				callback(tx),
			),
		},
	};
});
vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/services/client-dept/client-dept.server", () => ({
	assertClientDeptsExist: mockAssertClientDeptsExist,
}));
vi.mock("#/services/client-auth/client-auth.server", () => ({
	clearClientUserCache: mockClearClientUserCache,
}));

import {
	createClientRole,
	deleteClientRole,
	getAllClientRoles,
	getClientRoleList,
	setClientRoleHooks,
	updateClientRole,
} from "#/services/client-role/client-role.server";

setClientRoleHooks({
	onRoleDeleted: mockOnRoleDeleted,
	onRoleDataScopeChanged: mockOnRoleDataScopeChanged,
});

describe("getClientRoleList", () => {
	it("返回分页列表及总数", async () => {
		const mockRoles = [
			{
				id: "r-1",
				name: "超级用户",
				slug: "client-super-admin",
				permissions: ["**"],
			},
			{ id: "r-2", name: "普通用户", slug: "normal-user", permissions: [] },
		];
		mockRows.mockResolvedValue(mockRoles);
		mockDb.$count.mockResolvedValue(2);

		const result = await getClientRoleList();
		expect(result.records).toEqual(mockRoles);
		expect(result.total).toBe(2);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("分页参数正确传递", async () => {
		mockRows.mockResolvedValue([]);
		mockDb.$count.mockResolvedValue(0);

		const result = await getClientRoleList({ page: 2, pageSize: 50 });
		expect(result.page).toBe(2);
		expect(result.pageSize).toBe(50);
	});

	it("支持关键词搜索", async () => {
		mockRows.mockResolvedValue([]);
		mockDb.$count.mockResolvedValue(0);

		const result = await getClientRoleList({ keyword: "用户" });
		expect(result.records).toEqual([]);
		expect(mockDb.select).toHaveBeenCalled();
	});
});

describe("getAllClientRoles", () => {
	it("返回全部角色（不分页）", async () => {
		const mockRoles = [
			{ id: "r-1", name: "超级用户", slug: "client-super-admin" },
		];
		mockRows.mockResolvedValue(mockRoles);

		const result = await getAllClientRoles();
		expect(result).toEqual(mockRoles);
	});
});

describe("createClientRole", () => {
	it("创建角色成功", async () => {
		const mockRecord = {
			id: "r-new",
			name: "新角色",
			slug: "new_role",
			permissions: [],
			description: null,
		};
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi.fn().mockResolvedValue([mockRecord]),
			})),
		});

		const result = await createClientRole({
			name: "新角色",
			slug: "new_role",
			permissions: [],
		});
		expect(result.id).toBe("r-new");
		expect(result.name).toBe("新角色");
		expect(result.slug).toBe("new_role");
	});

	it("创建时写入数据范围，指定部门会先校验部门存在", async () => {
		vi.clearAllMocks();
		const valuesSpy = vi.fn(() => ({
			returning: vi.fn().mockResolvedValue([{ id: "r-new" }]),
		}));
		mockDb.insert.mockReturnValue({ values: valuesSpy });

		await createClientRole({
			name: "财务",
			slug: "finance",
			permissions: [],
			dataScope: { scope: "custom_depts", deptIds: ["d-1"] },
		});

		expect(mockAssertClientDeptsExist).toHaveBeenCalledWith(["d-1"]);
		expect(valuesSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				dataScope: { scope: "custom_depts", deptIds: ["d-1"] },
			}),
		);
	});
});

describe("updateClientRole", () => {
	it("部分更新角色名称", async () => {
		const mockRecord = {
			id: "r-1",
			name: "超级用户",
			slug: "client-super-admin",
			permissions: ["**"],
		};
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([mockRecord]),
				})),
			})),
		});

		const result = await updateClientRole("r-1", { name: "超级用户" });
		expect(result?.name).toBe("超级用户");
	});

	it("部分更新角色权限", async () => {
		const mockRecord = {
			id: "r-1",
			name: "超级用户",
			slug: "client-super-admin",
			permissions: ["**"],
		};
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([mockRecord]),
				})),
			})),
		});

		const result = await updateClientRole("r-1", { permissions: ["**"] });
		expect(result?.permissions).toEqual(["**"]);
	});

	it("更新数据范围后失效数据范围解析缓存", async () => {
		vi.clearAllMocks();
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "r-1", name: "财务" }]),
				})),
			})),
		});

		await updateClientRole("r-1", { dataScope: { scope: "dept" } });

		expect(mockAssertClientDeptsExist).not.toHaveBeenCalled();
		expect(mockOnRoleDataScopeChanged).toHaveBeenCalled();
	});
});

describe("deleteClientRole", () => {
	beforeEach(() => vi.clearAllMocks());

	it("角色不存在时返回 false", async () => {
		mockRows.mockResolvedValue([]);

		const result = await deleteClientRole("不存在的ID");
		expect(result).toBe(false);
		expect(mockOnRoleDeleted).not.toHaveBeenCalled();
	});

	it("删除成功返回 true，并清理该角色的表单权限残留", async () => {
		mockRows
			.mockResolvedValueOnce([
				{
					id: "r-1",
					name: "旧角色",
					slug: "old_role",
				},
			])
			.mockResolvedValueOnce([]);

		const result = await deleteClientRole("r-1");
		expect(result).toBe(true);
		expect(mockOnRoleDeleted).toHaveBeenCalledWith("r-1");
	});

	it("摘除持有该角色的用户引用并清用户缓存", async () => {
		mockRows
			.mockResolvedValueOnce([{ id: "r-1", name: "旧角色", slug: "old_role" }])
			.mockResolvedValueOnce([{ id: "u-1", clientRoleIds: ["r-1", "r-2"] }]);

		const result = await deleteClientRole("r-1");

		expect(result).toBe(true);
		expect(mockTxSet).toHaveBeenCalledWith(
			expect.objectContaining({ clientRoleIds: ["r-2"] }),
		);
		expect(mockClearClientUserCache).toHaveBeenCalledWith("u-1");
	});
});
