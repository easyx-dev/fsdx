/**
 * 报表配置 CRUD 与仪表盘运行
 *
 * 快照读写与聚合的细节在 report-snapshot.test.ts，数据集查询边界在
 * report-dataset.test.ts；这里覆盖剩余的配置读写与「单组件失败不影响整板」。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, mockDb, mockLogger } = vi.hoisted(() => {
	const selectQueue: unknown[][] = [];
	const rows = vi.fn(() =>
		Promise.resolve(selectQueue.length > 0 ? selectQueue.shift() : []),
	);

	const chain: Record<string, unknown> = {};
	for (const method of [
		"from",
		"leftJoin",
		"where",
		"limit",
		"orderBy",
		"offset",
	]) {
		chain[method] = vi.fn(() => chain);
	}

	const updateReturning = vi.fn(() =>
		Promise.resolve(selectQueue.shift() ?? []),
	);
	const updateChain: Record<string, unknown> = {
		set: vi.fn(() => updateChain),
		where: vi.fn(() => updateChain),
		returning: updateReturning,
	};
	Object.defineProperty(updateChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			Promise.resolve(undefined).then(onFulfilled),
	});

	const insertReturning = vi.fn(() =>
		Promise.resolve(selectQueue.shift() ?? []),
	);
	const insertChain = {
		values: vi.fn(() => ({ returning: insertReturning, then: undefined })),
	};

	// 让 chain 以队列方式产出结果
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});

	return {
		selectQueue,
		mockDb: {
			select: vi.fn(() => chain),
			update: vi.fn(() => updateChain),
			insert: vi.fn(() => insertChain),
		},
		mockLogger: {
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
			debug: vi.fn(),
		},
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));
vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));

import {
	deleteReportDashboard,
	deleteReportDataset,
	deleteReportWidget,
	getReportDashboardByCode,
	getReportDatasetByCode,
	listReportDashboards,
	listReportDatasets,
	listReportWidgets,
	runDashboard,
	saveReportDashboard,
	saveReportDataset,
	saveReportWidget,
} from "../report.server";

const dataset = {
	id: "d1",
	code: "expense",
	name: "报销",
	primaryFormCode: "expense",
	joins: [],
	fields: [{ key: "amount" }],
};

const widget = {
	id: "w1",
	datasetId: "d1",
	name: "合计",
	type: "metric",
	config: { measures: [{ field: "amount", agg: "sum" }] },
};

describe("数据集读写", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("listReportDatasets 只取未删除记录", async () => {
		selectQueue.push([dataset]);
		expect(await listReportDatasets()).toHaveLength(1);
	});

	it("getReportDatasetByCode 未命中返回 null", async () => {
		selectQueue.push([]);
		expect(await getReportDatasetByCode("nope")).toBeNull();
	});

	it("保存数据集时校验 join 的表单存在", async () => {
		selectQueue.push([]);
		await expect(
			saveReportDataset({
				code: "ds",
				name: "数据集",
				primaryFormCode: "expense",
				joins: [{ field: "ref", formCode: "missing" }],
				fields: [{ key: "amount" }],
			}),
		).rejects.toThrow(/不存在/);
	});

	it("更新不存在的数据集时报错", async () => {
		selectQueue.push([]);
		await expect(
			saveReportDataset({
				id: "d9",
				code: "ds",
				name: "数据集",
				primaryFormCode: "expense",
				fields: [{ key: "amount" }],
			}),
		).rejects.toThrow(/数据集不存在/);
	});

	it("更新成功返回新记录", async () => {
		selectQueue.push([{ ...dataset, name: "新名" }]);
		const saved = await saveReportDataset({
			id: "d1",
			code: "expense",
			name: "新名",
			primaryFormCode: "expense",
			fields: [{ key: "amount" }],
		});
		expect(saved.name).toBe("新名");
	});

	it("新建数据集走 insert", async () => {
		selectQueue.push([dataset]);
		const saved = await saveReportDataset({
			code: "expense",
			name: "报销",
			primaryFormCode: "expense",
			fields: [{ key: "amount" }],
		});
		expect(saved.id).toBe("d1");
		expect(mockDb.insert).toHaveBeenCalled();
	});

	it("deleteReportDataset 走软删除", async () => {
		await deleteReportDataset("d1");
		expect(mockDb.update).toHaveBeenCalled();
	});
});

describe("组件读写", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("listReportWidgets 按数据集过滤", async () => {
		selectQueue.push([widget]);
		expect(await listReportWidgets("d1")).toHaveLength(1);
	});

	it("更新不存在的组件时报错", async () => {
		selectQueue.push([]);
		await expect(
			saveReportWidget({
				id: "w9",
				datasetId: "d1",
				name: "合计",
				type: "metric",
				config: {},
			}),
		).rejects.toThrow(/组件不存在/);
	});

	it("新建组件走 insert", async () => {
		selectQueue.push([widget]);
		const saved = await saveReportWidget({
			datasetId: "d1",
			name: "合计",
			type: "metric",
			config: {},
		});
		expect(saved.id).toBe("w1");
	});

	it("deleteReportWidget 走软删除", async () => {
		await deleteReportWidget("w1");
		expect(mockDb.update).toHaveBeenCalled();
	});
});

describe("仪表盘读写", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("listReportDashboards 只取未删除记录", async () => {
		selectQueue.push([{ id: "b1" }]);
		expect(await listReportDashboards()).toHaveLength(1);
	});

	it("按编码取仪表盘未命中返回 null", async () => {
		selectQueue.push([]);
		expect(await getReportDashboardByCode("nope")).toBeNull();
	});

	it("更新不存在的仪表盘时报错", async () => {
		selectQueue.push([]);
		await expect(
			saveReportDashboard({
				id: "b9",
				code: "board",
				name: "看板",
				widgets: [],
			}),
		).rejects.toThrow(/仪表盘不存在/);
	});

	it("新建仪表盘走 insert", async () => {
		selectQueue.push([{ id: "b1", name: "看板" }]);
		const saved = await saveReportDashboard({
			code: "board",
			name: "看板",
			widgets: [],
		});
		expect(saved.id).toBe("b1");
	});

	it("deleteReportDashboard 走软删除", async () => {
		await deleteReportDashboard("b1");
		expect(mockDb.update).toHaveBeenCalled();
	});
});

describe("runDashboard", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("已删组件被跳过，结果按仪表盘顺序组装并夹取 span", async () => {
		const board = {
			id: "b1",
			code: "board",
			name: "看板",
			widgets: [{ widgetId: "w1", span: 99 }, { widgetId: "w2" }],
		} as never;

		// w1：组件行 + 数据集行 + 主表单定义行
		selectQueue.push([widget]);
		selectQueue.push([dataset]);
		selectQueue.push([{ id: "def-1" }]);
		// w2：组件已被软删（查询为空）→ 跳过
		selectQueue.push([]);

		const results = await runDashboard({
			dashboard: board,
			scopeResolver: async () => ({ kind: "all" }),
		});

		expect(results).toHaveLength(1);
		expect(results[0]?.widgetId).toBe("w1");
		expect(results[0]?.span).toBe(24);
	});

	it("单个组件查询失败被跳过并留痕，不影响其它组件", async () => {
		const board = {
			id: "b1",
			widgets: [{ widgetId: "w1" }, { widgetId: "w2" }],
		} as never;

		// 两个组件的组件行 + 数据集行 + 主表单定义行
		selectQueue.push([widget]);
		selectQueue.push([dataset]);
		selectQueue.push([{ id: "def-1" }]);
		selectQueue.push([{ ...widget, id: "w2" }]);
		selectQueue.push([dataset]);
		selectQueue.push([{ id: "def-1" }]);

		// 第一次解析数据范围失败（w1），之后恢复正常（w2）
		let first = true;
		const results = await runDashboard({
			dashboard: board,
			scopeResolver: async () => {
				if (first) {
					first = false;
					throw new Error("boom");
				}
				return { kind: "all" };
			},
		});

		expect(results.map((item) => item.widgetId)).toEqual(["w2"]);
		expect(mockLogger.warn).toHaveBeenCalledTimes(1);
	});
});
