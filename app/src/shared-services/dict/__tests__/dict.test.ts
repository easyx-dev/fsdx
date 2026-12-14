/**
 * 字典管理测试：CRUD + 缓存操作
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { dictCache as dictCacheMock } from "#/shared-services/dict/dict.cache";
import type { TestCache } from "#/test-utils/cache-mock";
import { extractSqlText } from "#/test-utils/sql-text";

const dictCache = dictCacheMock as unknown as TestCache;

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

// 模板的 SEED_DICTS 默认为空，此处注入样本以覆盖播种逻辑（保留 PRESET_DICTS 真实值）
vi.mock("#/constants", async (importOriginal) => {
	const actual = await importOriginal<typeof import("#/constants")>();
	return {
		...actual,
		SEED_DICTS: [
			{
				slug: "seed_status",
				name: "播种状态",
				description: "播种用示例字典",
				items: [
					{ label: "启用", value: "on", sortOrder: 0, color: "green" },
					{ label: "停用", value: "off", sortOrder: 1 },
				],
			},
		],
	};
});

vi.mock("#/shared-services/dict/dict.cache", async () => {
	const { createTestCache } = await import("#/test-utils/cache-mock");
	return { dictCache: createTestCache() };
});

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
		mockDb: {
			select: vi.fn(() => chain),
			$count: vi.fn(),
			insert: vi.fn(() => ({ values: vi.fn(() => ({ returning: vi.fn() })) })),
			update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
			delete: vi.fn(() => ({ where: vi.fn() })),
			transaction: vi.fn(async (fn: (tx: unknown) => Promise<void>) => {
				const txMock = {
					select: vi.fn(() => chain),
					update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
					insert: vi.fn(() => ({ values: vi.fn() })),
					delete: vi.fn(() => ({ where: vi.fn() })),
				};
				await fn(txMock);
			}),
		},
	};
});
vi.mock("#/db", () => ({
	db: mockDb,
	withTransaction: mockDb.transaction,
}));

import {
	createDict,
	createDictItemData,
	deleteDict,
	deleteDictItemRecord,
	ensurePresetDicts,
	ensureSeedDicts,
	exportAllDicts,
	getAllDictOptions,
	getDictItems,
	getDictList,
	importDicts,
	setDictItemStatus,
	updateDictItemRecord,
	updateDictItemSortOrder,
	updateDictRecord,
} from "#/shared-services/dict/dict.server";

describe("getDictList", () => {
	it("返回字典列表", async () => {
		mockRows.mockResolvedValue([]);
		const result = await getDictList();
		expect(Array.isArray(result)).toBe(true);
	});
});
describe("createDict", () => {
	it("创建字典并更新缓存", async () => {
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi
					.fn()
					.mockResolvedValue([
						{ id: "d-1", slug: "test_dict", name: "测试字典" },
					]),
			})),
		});

		const result = await createDict({ name: "测试字典", slug: "test_dict" });
		expect(result.slug).toBe("test_dict");
		expect(dictCache.peek("test_dict")).toEqual({});
	});
});
describe("deleteDict", () => {
	beforeEach(() => vi.clearAllMocks());
	it("删除成功返回 true", async () => {
		// findFirst 返回存在记录，loadDictCache 的两个 select 返回空
		mockRows
			.mockReset()
			.mockResolvedValueOnce([{ id: "d-1", slug: "old_dict" }])
			.mockResolvedValue([]);
		dictCache.seed("old_dict", {});
		const result = await deleteDict("d-1");
		expect(result).toBe(true);
	});
	it("不存在的字典返回 false", async () => {
		mockRows.mockReset().mockResolvedValue([]);
		const result = await deleteDict("不存在");
		expect(result).toBe(false);
	});
});

describe("getAllDictOptions", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		dictCache.reset();
	});

	it("按 slug 分组返回字典选项", async () => {
		// 预置缓存：user_status 两个选项 + order_status 一个选项
		dictCache.seed("user_status", {
			active: { label: "启用", color: "green" },
			disabled: { label: "禁用", color: "red" },
		} as any);
		dictCache.seed("order_status", {
			paid: { label: "已支付", color: "blue" },
		} as any);
		mockRows.mockResolvedValue([]);

		const result = await getAllDictOptions();

		expect(result).toEqual({
			user_status: [
				{ label: "启用", value: "active", color: "green" },
				{ label: "禁用", value: "disabled", color: "red" },
			],
			order_status: [{ label: "已支付", value: "paid", color: "blue" }],
		});
	});

	it("无缓存数据时返回空对象", async () => {
		mockRows.mockResolvedValue([]);

		const result = await getAllDictOptions();

		expect(result).toEqual({});
	});
});

describe("ensurePresetDicts", () => {
	beforeEach(() => vi.clearAllMocks());

	it("全部预置字典缺失时逐个创建并写入子项", async () => {
		mockRows.mockReset().mockResolvedValue([]);
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi
					.fn()
					.mockResolvedValue([
						{ id: "d-1", slug: "user_status", name: "用户状态" },
					]),
			})),
		});

		await ensurePresetDicts();

		expect(mockDb.select).toHaveBeenCalledTimes(1);
		expect(mockDb.insert).toHaveBeenCalled();
	});

	it("预置字典已存在时跳过创建", async () => {
		mockRows.mockReset().mockResolvedValue([
			{
				id: "d-1",
				slug: "user_status",
				name: "用户状态",
			},
		]);

		await ensurePresetDicts();

		expect(mockDb.insert).not.toHaveBeenCalled();
	});
});

describe("ensureSeedDicts", () => {
	beforeEach(() => vi.clearAllMocks());

	it("字典缺失时创建字典并写入全部条目", async () => {
		mockRows.mockReset().mockResolvedValue([]);
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi
					.fn()
					.mockResolvedValue([
						{ id: "d-seed", slug: "seed_status", name: "播种状态" },
					]),
			})),
		});

		await ensureSeedDicts();

		// 1 次建字典 + 2 次写条目
		expect(mockDb.insert).toHaveBeenCalledTimes(3);
	});

	it("字典已存在时跳过播种", async () => {
		mockRows
			.mockReset()
			.mockResolvedValue([
				{ id: "d-seed", slug: "seed_status", name: "播种状态" },
			]);

		await ensureSeedDicts();

		expect(mockDb.insert).not.toHaveBeenCalled();
	});
});

describe("importDicts", () => {
	it("导入新字典类型", async () => {
		// existingDicts 查询 + dict findFirst 均返回空
		mockRows.mockReset().mockResolvedValue([]);

		const result = await importDicts({
			dicts: [{ name: "测试字典", slug: "new-dict" }],
			dictItems: [],
		});

		expect(result.dictsCreated).toBe(1);
		expect(result.dictsUpdated).toBe(0);
		expect(result.itemsCreated).toBe(0);
		expect(result.itemsUpdated).toBe(0);
		expect(result.itemsSkipped).toBe(0);
	});

	it("更新已有字典类型", async () => {
		// existingDicts 查询空，dict findFirst 命中
		mockRows
			.mockReset()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "d-1", slug: "dict1" }])
			.mockResolvedValue([]);

		const result = await importDicts({
			dicts: [{ name: "更新后的字典", slug: "dict1" }],
			dictItems: [],
		});

		expect(result.dictsCreated).toBe(0);
		expect(result.dictsUpdated).toBe(1);
	});

	it("导入新字典条目", async () => {
		// existingDicts 空 → dict findFirst 命中 → dictItem findFirst 空
		mockRows
			.mockReset()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "d-1", slug: "dict1" }])
			.mockResolvedValueOnce([])
			.mockResolvedValue([]);

		const result = await importDicts({
			dicts: [{ name: "字典1", slug: "dict1" }],
			dictItems: [{ dictSlug: "dict1", label: "条目1", value: "v1" }],
		});

		expect(result.dictsUpdated).toBe(1);
		expect(result.itemsCreated).toBe(1);
		expect(result.itemsUpdated).toBe(0);
	});

	it("更新已有字典条目", async () => {
		// existingDicts 空 → dict findFirst 命中 → dictItem findFirst 命中
		mockRows
			.mockReset()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "d-1", slug: "dict1" }])
			.mockResolvedValueOnce([{ id: "di-1" }])
			.mockResolvedValue([]);

		const result = await importDicts({
			dicts: [{ name: "字典1", slug: "dict1" }],
			dictItems: [{ dictSlug: "dict1", label: "条目1", value: "v1" }],
		});

		expect(result.dictsUpdated).toBe(1);
		expect(result.itemsCreated).toBe(0);
		expect(result.itemsUpdated).toBe(1);
	});

	it("跳过未知 dictSlug 的条目", async () => {
		// existingDicts 空 → dict findFirst 空（创建），未知条目被跳过
		mockRows
			.mockReset()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValue([]);

		const result = await importDicts({
			dicts: [{ name: "字典A", slug: "a" }],
			dictItems: [{ dictSlug: "unknown", label: "孤立条目", value: "v1" }],
		});

		expect(result.dictsCreated).toBe(1);
		expect(result.itemsSkipped).toBe(1);
		expect(result.itemsCreated).toBe(0);
	});

	it("混合导入统计", async () => {
		// existingDicts 空 → dict1 空 → dict2 命中 → item1 空 → item2 命中
		mockRows
			.mockReset()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "d-2", slug: "existing" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "di-2" }])
			.mockResolvedValue([]);

		const result = await importDicts({
			dicts: [
				{ name: "新字典", slug: "new" },
				{ name: "已存在字典", slug: "existing" },
			],
			dictItems: [
				{ dictSlug: "new", label: "新条目", value: "v1" },
				{ dictSlug: "existing", label: "已存在条目", value: "v2" },
				{ dictSlug: "unknown", label: "孤立条目", value: "v3" },
			],
		});

		expect(result.dictsCreated).toBe(1);
		expect(result.dictsUpdated).toBe(1);
		expect(result.itemsCreated).toBe(1);
		expect(result.itemsUpdated).toBe(1);
		expect(result.itemsSkipped).toBe(1);
	});
});

/** 一条字典条目行 */
function itemRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "di-1",
		dictSlug: "custom_dict",
		label: "选项一",
		value: "v1",
		sortOrder: 0,
		status: "active",
		extraType: null,
		extra: null,
		color: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		deletedAt: null,
		...overrides,
	};
}

/** 一条字典行 */
function dictRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "d-1",
		name: "自定义字典",
		slug: "custom_dict",
		description: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		deletedAt: null,
		...overrides,
	};
}

/** 调用后的共享 select 链（dict.test 的 db.select 恒返回同一链对象） */
function selectChain(): any {
	return mockDb.select.mock.results[0]?.value;
}

/** 只返回一行结果的 update 链 */
function updateReturning(rows: unknown[]) {
	return {
		set: vi.fn(() => ({
			where: vi.fn(() => ({ returning: vi.fn().mockResolvedValue(rows) })),
		})),
	};
}

describe("getDictItems", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("返回标准分页结构", async () => {
		mockRows.mockResolvedValue([itemRow()]);
		mockDb.$count.mockResolvedValue(1);

		const result = await getDictItems({ dictSlug: "custom_dict" });

		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("按字典 slug 与未删除条件过滤", async () => {
		mockDb.$count.mockResolvedValue(0);

		await getDictItems({ dictSlug: "custom_dict" });

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("dict_slug");
		expect(where).toContain("custom_dict");
		expect(where).toContain("deleted_at");
		expect(where).toContain("is null");
	});

	it("未指定排序时按 sortOrder 升序", async () => {
		mockDb.$count.mockResolvedValue(0);

		await getDictItems({ dictSlug: "custom_dict" });

		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]);
		expect(orderBy).toContain("sort_order");
		expect(orderBy).toContain("asc");
	});

	it("白名单内排序字段生效", async () => {
		mockDb.$count.mockResolvedValue(0);

		await getDictItems({
			dictSlug: "custom_dict",
			sortField: "createdAt",
			sortOrder: "ascend",
		});

		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]);
		expect(orderBy).toContain("created_at");
		expect(orderBy).toContain("asc");
	});

	it("非法排序字段回退到默认列，不拼接注入内容", async () => {
		mockDb.$count.mockResolvedValue(0);

		await getDictItems({
			dictSlug: "custom_dict",
			sortField: "label; DROP TABLE dict_item",
		});

		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]);
		expect(orderBy).toContain("sort_order");
		expect(orderBy).not.toContain("drop table");
	});

	it("分页参数落到 limit 与 offset", async () => {
		mockDb.$count.mockResolvedValue(0);

		const result = await getDictItems({
			dictSlug: "custom_dict",
			page: 3,
			pageSize: 5,
		});

		expect(selectChain().limit).toHaveBeenCalledWith(5);
		expect(selectChain().offset).toHaveBeenCalledWith(10);
		expect(result.page).toBe(3);
		expect(result.pageSize).toBe(5);
	});

	it("空列表返回 records 空数组", async () => {
		mockDb.$count.mockResolvedValue(0);

		const result = await getDictItems({ dictSlug: "custom_dict" });

		expect(result.records).toEqual([]);
		expect(result.total).toBe(0);
	});
});

describe("updateDictRecord", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("字典不存在时返回 false", async () => {
		mockRows.mockResolvedValue([]);

		expect(await updateDictRecord("d-ghost", { name: "改名" })).toBe(false);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("成功更新返回 true 并刷新缓存", async () => {
		mockRows
			.mockResolvedValueOnce([dictRow({ slug: "custom_dict" })])
			.mockResolvedValue([]);
		mockDb.update.mockReturnValue(
			updateReturning([dictRow({ name: "新名字" })]),
		);

		expect(await updateDictRecord("d-1", { name: "新名字" })).toBe(true);
		// findFirst + 缓存重载的两次查询
		expect(mockDb.select).toHaveBeenCalledTimes(3);
		expect(selectChain().where).toHaveBeenCalled();
	});

	it("更新未命中行时返回 false 且不刷新缓存", async () => {
		mockRows.mockResolvedValueOnce([dictRow()]).mockResolvedValue([]);
		mockDb.update.mockReturnValue(updateReturning([]));

		expect(await updateDictRecord("d-1", { name: "改名" })).toBe(false);
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("预置字典修改 slug 时拒绝", async () => {
		mockRows.mockResolvedValue([dictRow({ slug: "user_status" })]);

		await expect(
			updateDictRecord("d-1", { slug: "renamed_dict" }),
		).rejects.toThrow("预置字典的标识(slug)不允许修改");
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("预置字典原样提交 slug 与改其它字段都允许", async () => {
		mockRows
			.mockResolvedValueOnce([dictRow({ slug: "user_status" })])
			.mockResolvedValue([]);
		mockDb.update.mockReturnValue(updateReturning([dictRow()]));

		expect(
			await updateDictRecord("d-1", { slug: "user_status", name: "用户状态" }),
		).toBe(true);
	});
});

describe("createDictItemData", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("插入条目并返回落库记录", async () => {
		const returning = vi.fn().mockResolvedValue([itemRow()]);
		const values = vi.fn(() => ({ returning }));
		mockDb.insert.mockReturnValue({ values });

		const result = await createDictItemData({
			dictSlug: "custom_dict",
			label: "选项一",
			value: "v1",
		});

		expect(result).toEqual(itemRow());
		expect(values).toHaveBeenCalledWith({
			dictSlug: "custom_dict",
			label: "选项一",
			value: "v1",
		});
	});

	it("写入后重新加载字典缓存", async () => {
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi.fn().mockResolvedValue([itemRow()]),
			})),
		});

		await createDictItemData({
			dictSlug: "custom_dict",
			label: "选项一",
			value: "v1",
		});

		// loadDictCache 的字典查询 + 条目查询
		expect(mockDb.select).toHaveBeenCalledTimes(2);
	});

	it("插入异常向调用方抛出", async () => {
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi.fn().mockRejectedValue(new Error("唯一约束冲突")),
			})),
		});

		await expect(
			createDictItemData({
				dictSlug: "custom_dict",
				label: "重复",
				value: "v1",
			}),
		).rejects.toThrow("唯一约束冲突");
	});
});

describe("updateDictItemRecord", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("非预置字典条目可改 value", async () => {
		mockRows
			.mockResolvedValueOnce([itemRow({ dictSlug: "custom_dict" })])
			.mockResolvedValue([]);
		mockDb.update.mockReturnValue(updateReturning([itemRow({ value: "v2" })]));

		expect(await updateDictItemRecord("di-1", { value: "v2" })).toBe(true);
	});

	it("预置字典条目的 value 不允许修改", async () => {
		mockRows.mockResolvedValue([itemRow({ dictSlug: "user_status" })]);

		await expect(
			updateDictItemRecord("di-1", { value: "renamed" }),
		).rejects.toThrow("预置字典条目的值(value)不允许修改");
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("预置字典条目改 label 等非 value 字段允许", async () => {
		mockRows
			.mockResolvedValueOnce([itemRow({ dictSlug: "user_status" })])
			.mockResolvedValue([]);
		mockDb.update.mockReturnValue(updateReturning([itemRow()]));

		expect(await updateDictItemRecord("di-1", { label: "正常" })).toBe(true);
	});

	it("未命中行时返回 false", async () => {
		mockRows.mockResolvedValue([]);
		mockDb.update.mockReturnValue(updateReturning([]));

		expect(await updateDictItemRecord("di-ghost", { label: "x" })).toBe(false);
	});
});

describe("updateDictItemSortOrder", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("记录不存在时返回 false 且不更新", async () => {
		mockRows.mockResolvedValue([]);

		expect(await updateDictItemSortOrder("di-ghost", 3)).toBe(false);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("成功写入新排序权重与 updatedAt", async () => {
		mockRows.mockResolvedValue([{ id: "di-1" }]);
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValue({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return { where: vi.fn() };
			}),
		} as never);

		expect(await updateDictItemSortOrder("di-1", 7)).toBe(true);
		expect(setPayload?.sortOrder).toBe(7);
		expect(setPayload?.updatedAt).toBeInstanceOf(Date);
	});

	it("只查未删除行（软删记录视为不存在）", async () => {
		mockRows.mockResolvedValue([]);

		await updateDictItemSortOrder("di-1", 1);

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("deleted_at");
		expect(where).toContain("is null");
	});
});

describe("setDictItemStatus", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("记录不存在时返回 false 且不更新", async () => {
		mockRows.mockResolvedValue([]);

		expect(await setDictItemStatus("di-ghost", "disabled")).toBe(false);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("成功写入新状态与 updatedAt", async () => {
		mockRows.mockResolvedValue([{ id: "di-1" }]);
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValue({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return { where: vi.fn() };
			}),
		} as never);

		expect(await setDictItemStatus("di-1", "disabled")).toBe(true);
		expect(setPayload?.status).toBe("disabled");
		expect(setPayload?.updatedAt).toBeInstanceOf(Date);
	});
});

describe("deleteDictItemRecord", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("记录不存在时返回 false", async () => {
		mockRows.mockResolvedValue([]);

		expect(await deleteDictItemRecord("di-ghost")).toBe(false);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("预置字典条目不允许删除", async () => {
		mockRows.mockResolvedValue([itemRow({ dictSlug: "user_status" })]);

		await expect(deleteDictItemRecord("di-1")).rejects.toThrow(
			"预置字典条目不允许删除",
		);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("软删除非预置条目并刷新缓存", async () => {
		mockRows
			.mockResolvedValueOnce([itemRow({ dictSlug: "custom_dict" })])
			.mockResolvedValue([]);
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValue({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return { where: vi.fn() };
			}),
		} as never);

		expect(await deleteDictItemRecord("di-1")).toBe(true);
		expect(setPayload?.deletedAt).toBeInstanceOf(Date);
		// findFirst + 缓存重载两次查询
		expect(mockDb.select).toHaveBeenCalledTimes(3);
	});
});

describe("exportAllDicts", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockReset().mockResolvedValue([]);
	});

	it("按字典归组条目并按创建顺序返回", async () => {
		mockRows
			.mockResolvedValueOnce([
				dictRow({ id: "d-1", slug: "user_status", name: "用户状态" }),
				dictRow({ id: "d-2", slug: "custom_dict", name: "自定义字典" }),
			])
			.mockResolvedValueOnce([
				itemRow({ id: "di-1", dictSlug: "user_status", value: "active" }),
				itemRow({ id: "di-2", dictSlug: "custom_dict", value: "v1" }),
				itemRow({ id: "di-3", dictSlug: "custom_dict", value: "v2" }),
			]);

		const result = await exportAllDicts();

		expect(result.dicts.map((d) => d.slug)).toEqual([
			"user_status",
			"custom_dict",
		]);
		expect(result.dicts[0].children.map((c) => c.value)).toEqual(["active"]);
		expect(result.dicts[1].children.map((c) => c.value)).toEqual(["v1", "v2"]);
	});

	it("无字典时返回空数组", async () => {
		const result = await exportAllDicts();

		expect(result).toEqual({ dicts: [] });
	});

	it("字典无条目时 children 为空数组", async () => {
		mockRows
			.mockResolvedValueOnce([dictRow({ slug: "empty_dict" })])
			.mockResolvedValueOnce([]);

		const result = await exportAllDicts();

		expect(result.dicts[0].children).toEqual([]);
	});

	it("只导出未删除的字典与条目", async () => {
		await exportAllDicts();

		const dictWhere = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(dictWhere).toContain("deleted_at");
		expect(dictWhere).toContain("is null");
	});
});
