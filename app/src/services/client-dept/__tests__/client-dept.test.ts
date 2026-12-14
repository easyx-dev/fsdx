/**
 * 客户端部门管理测试：树读取、成员数聚合、CRUD、移动与删除约束
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearNamespace } from "#/shared-services/cache";

const { mockOnDeptRemoved, mockOnDeptTreeChanged } = vi.hoisted(() => ({
	mockOnDeptRemoved: vi.fn().mockResolvedValue({ roleRules: 0, overrides: 0 }),
	mockOnDeptTreeChanged: vi.fn(),
}));

const { mockDb, mockRows, mockTx } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
		offset: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
		groupBy: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});

	const tx = {
		update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
	};

	return {
		mockRows: rows,
		mockTx: tx,
		mockDb: {
			$count: vi.fn(),
			select: vi.fn(() => chain),
			insert: vi.fn(() => ({
				values: vi.fn(() => ({ returning: vi.fn() })),
			})),
			update: vi.fn(() => ({
				set: vi.fn(() => ({ where: vi.fn(() => ({ returning: vi.fn() })) })),
			})),
			transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
				callback(tx),
			),
		},
	};
});

vi.mock("#/db", () => ({ db: mockDb }));

import { clientDeptCache } from "#/services/client-dept/client-dept.cache";
import {
	assertClientDeptExists,
	assertClientDeptsExist,
	clearClientDeptCache,
	countMembers,
	createClientDept,
	deleteClientDept,
	getClientDeptBriefs,
	getClientDeptLeader,
	getClientDeptRows,
	getClientDeptSubtreeIds,
	getClientOrgTree,
	moveClientDept,
	resolveDeptOrg,
	setClientDeptHooks,
	updateClientDept,
} from "#/services/client-dept/client-dept.server";
import { clientOrgCache } from "#/services/client-org/client-org.cache";

setClientDeptHooks({
	onDeptRemoved: mockOnDeptRemoved,
	onDeptTreeChanged: mockOnDeptTreeChanged,
});

/** 部门行构造器 */
function dept(partial: {
	id: string;
	orgId?: string;
	parentId?: string | null;
	name?: string;
	code?: string;
	sortOrder?: number;
	path?: string;
}) {
	const { id } = partial;
	return {
		id,
		orgId: partial.orgId ?? "o-1",
		parentId: partial.parentId ?? null,
		name: partial.name ?? id,
		code: partial.code ?? id,
		sortOrder: partial.sortOrder ?? 0,
		path: partial.path ?? `/${id}/`,
		leaderUserId: null,
		description: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
	};
}

/** 组织行构造器 */
function org(id: string, code = "HQ", name = "总部") {
	return {
		id,
		code,
		name,
		description: null,
		sortOrder: 0,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
	};
}

/** 记录 insert 的 values，并把 values 原样作为 returning 结果 */
let insertedValues: Record<string, unknown> | undefined;
function stubDeptInsert() {
	mockDb.insert.mockImplementation(
		() =>
			({
				values: vi.fn((values: Record<string, unknown>) => {
					insertedValues = values;
					return { returning: vi.fn().mockResolvedValue([values]) };
				}),
			}) as never,
	);
}

beforeEach(async () => {
	vi.clearAllMocks();
	await clearNamespace(clientDeptCache);
	await clearNamespace(clientOrgCache);
	insertedValues = undefined;
	mockRows.mockReset().mockResolvedValue([]);
});

describe("getClientDeptRows", () => {
	it("返回全部未删部门", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);

		const result = await getClientDeptRows();

		expect(result.map((row) => row.id)).toEqual(["d-1"]);
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("命中缓存时不再查库", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);

		await getClientDeptRows();
		await getClientDeptRows();

		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});
});

describe("getClientDeptBriefs", () => {
	it("空 id 数组直接返回空", async () => {
		const result = await getClientDeptBriefs([]);
		expect(result).toEqual([]);
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("按 id 过滤命中部门", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "d-1" }),
			dept({ id: "d-2" }),
			dept({ id: "d-3" }),
		]);

		const result = await getClientDeptBriefs(["d-1", "d-3"]);

		expect(result.map((row) => row.id)).toEqual(["d-1", "d-3"]);
	});
});

describe("assertClientDeptExists", () => {
	it("存在时返回部门记录", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);

		const result = await assertClientDeptExists("d-1");

		expect(result.id).toBe("d-1");
	});

	it("不存在时抛错", async () => {
		await expect(assertClientDeptExists("missing")).rejects.toThrow(
			"部门不存在或已删除",
		);
	});
});

describe("resolveDeptOrg", () => {
	it("空集合返回 null（归属可选）", async () => {
		const result = await resolveDeptOrg([]);
		expect(result).toBe(null);
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("同组织部门集合返回组织 id", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "d-1", orgId: "o-1" }),
			dept({ id: "d-2", orgId: "o-1" }),
		]);

		expect(await resolveDeptOrg(["d-1", "d-2"])).toBe("o-1");
	});

	it("存在无效部门时抛错", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);

		await expect(resolveDeptOrg(["d-1", "missing"])).rejects.toThrow(
			"存在无效或已删除的部门",
		);
	});

	it("跨组织部门集合时抛错", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "d-1", orgId: "o-1" }),
			dept({ id: "d-2", orgId: "o-2" }),
		]);

		await expect(resolveDeptOrg(["d-1", "d-2"])).rejects.toThrow(
			"一个用户的部门必须属于同一组织",
		);
	});
});

describe("getClientDeptSubtreeIds", () => {
	it("返回自身与全部后代 id", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "a", path: "/a/" }),
			dept({ id: "b", parentId: "a", path: "/a/b/" }),
			dept({ id: "c", parentId: "b", path: "/a/b/c/" }),
			dept({ id: "d", path: "/d/" }),
		]);

		expect(await getClientDeptSubtreeIds("a")).toEqual(["a", "b", "c"]);
	});
});

describe("countMembers", () => {
	it("分别聚合部门直属人数与组织去重人数", async () => {
		mockRows
			.mockResolvedValueOnce([
				{ deptId: "d-1", total: 2 },
				{ deptId: "d-2", total: 1 },
			])
			.mockResolvedValueOnce([{ orgId: "o-1", total: 3 }]);

		const result = await countMembers();

		expect(result.byDept.get("d-1")).toBe(2);
		expect(result.byDept.get("d-2")).toBe(1);
		expect(result.byOrg.get("o-1")).toBe(3);
	});

	it("无归属数据时返回空映射", async () => {
		const result = await countMembers();

		expect(result.byDept.size).toBe(0);
		expect(result.byOrg.size).toBe(0);
	});
});

describe("getClientOrgTree", () => {
	it("按组织分组挂载部门树并带成员数与全路径", async () => {
		// 并发选取顺序：countMembers 两次（无缓存读）→ 组织 → 部门
		mockRows
			.mockResolvedValueOnce([{ deptId: "b", total: 2 }])
			.mockResolvedValueOnce([{ orgId: "o-1", total: 5 }])
			.mockResolvedValueOnce([org("o-1")])
			.mockResolvedValueOnce([
				dept({ id: "a", name: "研发部", path: "/a/", sortOrder: 1 }),
				dept({
					id: "b",
					name: "前端组",
					parentId: "a",
					path: "/a/b/",
					sortOrder: 1,
				}),
			]);

		const tree = await getClientOrgTree();

		expect(tree).toHaveLength(1);
		expect(tree[0]?.kind).toBe("org");
		expect(tree[0]?.memberCount).toBe(5);
		expect(tree[0]?.pathNames).toBe("总部");
		expect(tree[0]?.children.map((node) => node.kind)).toEqual(["dept"]);
		expect(tree[0]?.children[0]?.children[0]?.id).toBe("b");
		expect(tree[0]?.children[0]?.children[0]?.memberCount).toBe(2);
		expect(tree[0]?.children[0]?.children[0]?.pathNames).toBe(
			"研发部 / 前端组",
		);
	});

	it("无组织时返回空树", async () => {
		expect(await getClientOrgTree()).toEqual([]);
	});
});

describe("createClientDept", () => {
	it("创建组织内根级部门并写入物化路径", async () => {
		mockRows.mockResolvedValueOnce([org("o-1")]).mockResolvedValue([]);
		stubDeptInsert();

		const result = await createClientDept({
			orgId: "o-1",
			code: "RD",
			name: "研发部",
		});

		expect(result.code).toBe("RD");
		expect(insertedValues?.parentId).toBe(null);
		expect(insertedValues?.orgId).toBe("o-1");
		expect(String(insertedValues?.path)).toMatch(/^\/[0-9a-f-]{36}\/$/);
	});

	it("创建子部门时路径拼接在父路径之后", async () => {
		mockRows
			.mockResolvedValueOnce([org("o-1")])
			.mockResolvedValueOnce([dept({ id: "p", path: "/p/" })])
			.mockResolvedValue([]);
		stubDeptInsert();

		await createClientDept({
			orgId: "o-1",
			parentId: "p",
			code: "FE",
			name: "前端组",
		});

		expect(String(insertedValues?.path)).toMatch(/^\/p\/[0-9a-f-]{36}\/$/);
	});

	it("编码在同一组织内重复时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([org("o-1")])
			.mockResolvedValueOnce([dept({ id: "d-1", orgId: "o-1", code: "RD" })])
			.mockResolvedValue([]);

		await expect(
			createClientDept({ orgId: "o-1", code: "RD", name: "研发部" }),
		).rejects.toThrow("部门编码「RD」在该组织内已存在");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("同级同名时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([org("o-1")])
			.mockResolvedValueOnce([
				dept({ id: "d-1", orgId: "o-1", name: "研发部" }),
			])
			.mockResolvedValue([]);

		await expect(
			createClientDept({ orgId: "o-1", code: "RD2", name: "研发部" }),
		).rejects.toThrow("同级下已存在同名部门");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("上级部门跨组织时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([org("o-1")])
			.mockResolvedValueOnce([dept({ id: "p", orgId: "o-2", path: "/p/" })])
			.mockResolvedValue([]);

		await expect(
			createClientDept({
				orgId: "o-1",
				parentId: "p",
				code: "FE",
				name: "前端组",
			}),
		).rejects.toThrow("上级部门必须与所属组织一致");
	});

	it("组织不存在时拒绝", async () => {
		await expect(
			createClientDept({ orgId: "missing", code: "RD", name: "研发部" }),
		).rejects.toThrow("组织不存在或已删除");
	});

	it("负责人不存在时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([org("o-1")])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([]);

		await expect(
			createClientDept({
				orgId: "o-1",
				code: "RD",
				name: "研发部",
				leaderUserId: "ghost",
			}),
		).rejects.toThrow("负责人不存在或已删除");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});
});

describe("updateClientDept", () => {
	it("改名成功", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1", name: "研发部" })]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi
						.fn()
						.mockResolvedValue([dept({ id: "d-1", name: "研发中心" })]),
				})),
			})),
		});

		const result = await updateClientDept("d-1", { name: "研发中心" });

		expect(result?.name).toBe("研发中心");
	});

	it("部门不存在时抛错", async () => {
		await expect(updateClientDept("missing", { name: "x" })).rejects.toThrow(
			"部门不存在或已删除",
		);
	});

	it("改编码撞车时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "d-1", code: "RD" }),
			dept({ id: "d-2", code: "FE" }),
		]);

		await expect(updateClientDept("d-1", { code: "FE" })).rejects.toThrow(
			"部门编码「FE」在该组织内已存在",
		);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("改名撞同级同名时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "d-1", name: "研发部" }),
			dept({ id: "d-2", name: "测试部" }),
		]);

		await expect(updateClientDept("d-1", { name: "测试部" })).rejects.toThrow(
			"同级下已存在同名部门",
		);
	});
});

describe("moveClientDept", () => {
	it("同级换序只重写排序权重", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "p", path: "/p/" }),
			dept({ id: "a", parentId: "p", path: "/p/a/", sortOrder: 0 }),
			dept({ id: "b", parentId: "p", path: "/p/b/", sortOrder: 1 }),
		]);

		await moveClientDept({
			id: "a",
			parentId: "p",
			siblingOrderIds: ["b", "a"],
		});

		expect(mockTx.update).toHaveBeenCalledTimes(3);
	});

	it("换父时重算自身与全部后代的物化路径", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "p", path: "/p/" }),
			dept({ id: "a", parentId: "p", path: "/p/a/" }),
			dept({ id: "x", parentId: "a", path: "/p/a/x/" }),
		]);

		await moveClientDept({ id: "a", parentId: null, siblingOrderIds: ["a"] });

		expect(mockTx.update).toHaveBeenCalledTimes(3);
		expect(mockDb.transaction).toHaveBeenCalledTimes(1);
	});

	it("移动成功后失效数据范围缓存（子树变化）", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "p", path: "/p/" }),
			dept({ id: "a", parentId: "p", path: "/p/a/" }),
			dept({ id: "b", parentId: "p", path: "/p/b/" }),
		]);

		await moveClientDept({
			id: "a",
			parentId: "b",
			siblingOrderIds: ["a"],
		});

		expect(mockOnDeptTreeChanged).toHaveBeenCalled();
	});

	it("跨组织移动时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "a", orgId: "o-1", path: "/a/" }),
			dept({ id: "p", orgId: "o-2", path: "/p/" }),
		]);

		await expect(
			moveClientDept({ id: "a", parentId: "p", siblingOrderIds: ["a"] }),
		).rejects.toThrow("部门不支持跨组织移动");
	});

	it("移入自身时拒绝", async () => {
		mockRows.mockResolvedValue([dept({ id: "a", path: "/a/" })]);

		await expect(
			moveClientDept({ id: "a", parentId: "a", siblingOrderIds: ["a"] }),
		).rejects.toThrow("不能将部门移入自身或其下级部门");
	});

	it("移入自身后代时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "a", path: "/a/" }),
			dept({ id: "b", parentId: "a", path: "/a/b/" }),
		]);

		await expect(
			moveClientDept({ id: "a", parentId: "b", siblingOrderIds: ["a"] }),
		).rejects.toThrow("不能将部门移入自身或其下级部门");
	});

	it("同级顺序缺少自身时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "p", path: "/p/" }),
			dept({ id: "a", parentId: "p", path: "/p/a/" }),
			dept({ id: "b", parentId: "p", path: "/p/b/" }),
		]);

		await expect(
			moveClientDept({ id: "a", parentId: "p", siblingOrderIds: ["b"] }),
		).rejects.toThrow("同级顺序数据必须包含被移动的部门");
	});

	it("同级顺序含非目标父下的部门时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "p", path: "/p/" }),
			dept({ id: "a", parentId: "p", path: "/p/a/" }),
			dept({ id: "x", parentId: null, path: "/x/" }),
		]);

		await expect(
			moveClientDept({ id: "a", parentId: "p", siblingOrderIds: ["a", "x"] }),
		).rejects.toThrow("同级顺序数据与目标上级不一致");
	});

	it("同级顺序含无效部门时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "p", path: "/p/" }),
			dept({ id: "a", parentId: "p", path: "/p/a/" }),
		]);

		await expect(
			moveClientDept({
				id: "a",
				parentId: "p",
				siblingOrderIds: ["a", "missing"],
			}),
		).rejects.toThrow("同级顺序中存在无效或已删除的部门");
	});

	it("部门不存在时抛错", async () => {
		await expect(
			moveClientDept({
				id: "missing",
				parentId: null,
				siblingOrderIds: ["missing"],
			}),
		).rejects.toThrow("部门不存在或已删除");
	});
});

describe("deleteClientDept", () => {
	it("部门不存在时返回 false", async () => {
		expect(await deleteClientDept("missing")).toBe(false);
	});

	it("仍有子部门时拒绝", async () => {
		mockRows.mockResolvedValue([
			dept({ id: "a", path: "/a/" }),
			dept({ id: "b", parentId: "a", path: "/a/b/" }),
		]);

		await expect(deleteClientDept("a")).rejects.toThrow(
			"该部门下仍有子部门，请先删除或迁移子部门",
		);
	});

	it("仍有成员时拒绝并给出人数", async () => {
		mockRows.mockResolvedValue([dept({ id: "a", path: "/a/" })]);
		mockDb.$count.mockResolvedValue(3);

		await expect(deleteClientDept("a")).rejects.toThrow(
			"该部门下仍有 3 位成员，请先移出成员",
		);
	});

	it("无子部门无成员时软删除成功，并清理数据权限中的部门引用", async () => {
		mockRows.mockResolvedValue([dept({ id: "a", path: "/a/" })]);
		mockDb.$count.mockResolvedValue(0);

		expect(await deleteClientDept("a")).toBe(true);
		expect(mockDb.update).toHaveBeenCalled();
		expect(mockOnDeptRemoved).toHaveBeenCalledWith("a");
	});
});

describe("assertClientDeptsExist", () => {
	beforeEach(async () => {
		await clearClientDeptCache();
		mockRows.mockResolvedValue([]);
	});

	it("空集合直接通过（调用方按 fail-closed 自行处理）", async () => {
		await expect(assertClientDeptsExist([])).resolves.toBeUndefined();
	});

	it("集合中有缺失部门即拒绝", async () => {
		mockRows.mockResolvedValue([dept({ id: "a" })]);

		await expect(assertClientDeptsExist(["a", "b"])).rejects.toThrow(
			"存在无效或已删除的部门",
		);
	});
});

describe("clearClientDeptCache", () => {
	it("清空后重新查库并拿到新数据", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);
		await getClientDeptRows();

		await clearClientDeptCache();
		mockRows.mockResolvedValue([dept({ id: "d-2" })]);
		const result = await getClientDeptRows();

		expect(result.map((row) => row.id)).toEqual(["d-2"]);
		expect(mockDb.select).toHaveBeenCalledTimes(2);
	});
});

describe("getClientDeptLeader", () => {
	it("部门不存在时返回 null", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);

		expect(await getClientDeptLeader("d-ghost")).toBeNull();
	});

	it("部门未设置负责人时返回 null 且不再查用户名", async () => {
		mockRows.mockResolvedValue([dept({ id: "d-1" })]);

		expect(await getClientDeptLeader("d-1")).toBeNull();
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("有负责人时返回用户 id 与用户名", async () => {
		mockRows
			.mockResolvedValueOnce([{ ...dept({ id: "d-1" }), leaderUserId: "u-1" }])
			.mockResolvedValueOnce([{ id: "u-1", username: "张三" }]);

		expect(await getClientDeptLeader("d-1")).toEqual({
			userId: "u-1",
			name: "张三",
		});
	});

	it("负责人账号查不到时姓名回落为空字符串", async () => {
		mockRows
			.mockResolvedValueOnce([{ ...dept({ id: "d-1" }), leaderUserId: "u-1" }])
			.mockResolvedValueOnce([]);

		expect(await getClientDeptLeader("d-1")).toEqual({
			userId: "u-1",
			name: "",
		});
	});
});
