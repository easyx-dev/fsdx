/**
 * 客户端组织管理测试：CRUD、编码/名称查重与同级排序
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearNamespace } from "#/shared-services/cache";

const { mockDb, mockRows, mockTx } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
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

import { clientOrgCache } from "#/services/client-org/client-org.cache";

import {
	assertClientOrgExists,
	clearClientOrgCache,
	createClientOrg,
	deleteClientOrg,
	getAllClientOrgs,
	getClientOrgBriefs,
	reorderClientOrgs,
	updateClientOrg,
} from "#/services/client-org/client-org.server";

/** 组织行构造器（省略时间字段） */
function orgRow(id: string, code: string, name: string, sortOrder = 0) {
	return {
		id,
		code,
		name,
		description: null,
		sortOrder,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
	};
}

beforeEach(async () => {
	vi.clearAllMocks();
	await clearNamespace(clientOrgCache);
	mockRows.mockReset().mockResolvedValue([]);
});

describe("getAllClientOrgs", () => {
	it("返回全部组织", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部", 1)]);

		const result = await getAllClientOrgs();

		expect(result).toEqual([orgRow("o-1", "HQ", "总部", 1)]);
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("命中缓存时不再查库", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部")]);

		await getAllClientOrgs();
		const second = await getAllClientOrgs();

		expect(second).toHaveLength(1);
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("无组织时返回空数组", async () => {
		const result = await getAllClientOrgs();
		expect(result).toEqual([]);
	});
});

describe("getClientOrgBriefs", () => {
	it("空 id 数组直接返回空", async () => {
		const result = await getClientOrgBriefs([]);
		expect(result).toEqual([]);
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("按 id 过滤命中组织", async () => {
		mockRows.mockResolvedValue([
			orgRow("o-1", "HQ", "总部"),
			orgRow("o-2", "BR", "分公司"),
			orgRow("o-3", "PL", "工厂"),
		]);

		const result = await getClientOrgBriefs(["o-1", "o-3"]);

		expect(result.map((row) => row.id)).toEqual(["o-1", "o-3"]);
	});
});

describe("assertClientOrgExists", () => {
	it("存在时返回组织记录", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部")]);

		const result = await assertClientOrgExists("o-1");

		expect(result.id).toBe("o-1");
	});

	it("不存在时抛错", async () => {
		mockRows.mockResolvedValue([]);

		await expect(assertClientOrgExists("missing")).rejects.toThrow(
			"组织不存在或已删除",
		);
	});
});

describe("createClientOrg", () => {
	it("创建成功", async () => {
		mockRows.mockResolvedValue([]);
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi.fn().mockResolvedValue([orgRow("o-new", "HQ", "总部")]),
			})),
		});

		const result = await createClientOrg({ code: "HQ", name: "总部" });

		expect(result.id).toBe("o-new");
		expect(mockDb.insert).toHaveBeenCalledTimes(1);
	});

	it("编码重复时拒绝", async () => {
		mockRows.mockResolvedValueOnce([{ id: "o-1" }]).mockResolvedValue([]);

		await expect(createClientOrg({ code: "HQ", name: "总部" })).rejects.toThrow(
			"组织编码「HQ」已存在",
		);
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("名称重复时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "o-1" }])
			.mockResolvedValue([]);

		await expect(
			createClientOrg({ code: "HQ2", name: "总部" }),
		).rejects.toThrow("组织名称「总部」已存在");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});
});

describe("updateClientOrg", () => {
	it("部分更新成功", async () => {
		mockRows
			.mockResolvedValueOnce([orgRow("o-1", "HQ", "总部")])
			.mockResolvedValue([]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi
						.fn()
						.mockResolvedValue([orgRow("o-1", "HQ", "集团总部")]),
				})),
			})),
		});

		const result = await updateClientOrg("o-1", { name: "集团总部" });

		expect(result?.name).toBe("集团总部");
	});

	it("组织不存在时抛错", async () => {
		mockRows.mockResolvedValue([]);

		await expect(updateClientOrg("missing", { name: "x" })).rejects.toThrow(
			"组织不存在或已删除",
		);
	});

	it("改编码撞车时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([orgRow("o-1", "HQ", "总部")])
			.mockResolvedValueOnce([{ id: "o-2" }])
			.mockResolvedValue([]);

		await expect(updateClientOrg("o-1", { code: "BR" })).rejects.toThrow(
			"组织编码「BR」已存在",
		);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("改名称撞车时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([orgRow("o-1", "HQ", "总部")])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "o-2" }])
			.mockResolvedValue([]);

		await expect(
			updateClientOrg("o-1", { code: "HQ", name: "分公司" }),
		).rejects.toThrow("组织名称「分公司」已存在");
	});
});

describe("deleteClientOrg", () => {
	it("组织不存在时返回 false", async () => {
		mockRows.mockResolvedValue([]);

		const result = await deleteClientOrg("missing");

		expect(result).toBe(false);
	});

	it("组织下仍有部门时拒绝", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部")]);
		mockDb.$count.mockResolvedValue(2);

		await expect(deleteClientOrg("o-1")).rejects.toThrow(
			"该组织下仍有部门，请先删除或迁移部门",
		);
	});

	it("组织为空时软删除成功", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部")]);
		mockDb.$count.mockResolvedValue(0);

		const result = await deleteClientOrg("o-1");

		expect(result).toBe(true);
		expect(mockDb.update).toHaveBeenCalled();
	});
});

describe("reorderClientOrgs", () => {
	it("按给定顺序重写排序权重", async () => {
		mockRows.mockResolvedValue([
			orgRow("o-1", "HQ", "总部"),
			orgRow("o-2", "BR", "分公司"),
		]);

		await reorderClientOrgs(["o-2", "o-1"]);

		expect(mockDb.transaction).toHaveBeenCalledTimes(1);
		expect(mockTx.update).toHaveBeenCalledTimes(2);
	});

	it("包含无效组织时拒绝", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部")]);

		await expect(reorderClientOrgs(["o-1", "missing"])).rejects.toThrow(
			"存在无效或已删除的组织",
		);
		expect(mockDb.transaction).not.toHaveBeenCalled();
	});
});

describe("clearClientOrgCache", () => {
	it("清空后重新查库并拿到新数据", async () => {
		mockRows.mockResolvedValue([orgRow("o-1", "HQ", "总部")]);
		await getAllClientOrgs();

		await clearClientOrgCache();
		mockRows.mockResolvedValue([orgRow("o-2", "BR", "分公司")]);
		const result = await getAllClientOrgs();

		expect(result.map((row) => row.id)).toEqual(["o-2"]);
		expect(mockDb.select).toHaveBeenCalledTimes(2);
	});
});
