/**
 * 报表快照链路：聚合口径属组件，快照必须按 `dataset + period + widget` 独立物化
 *
 * 覆盖点：纯函数聚合 / 组件 config 解析 / 物化写入的键 / 读取命中与未命中分支。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRows, mockSelectChain, mockInsertValues, mockDb } = vi.hoisted(
	() => {
		const rows = vi.fn().mockResolvedValue([]);
		const chain: Record<string, unknown> = {
			from: vi.fn(() => chain),
			leftJoin: vi.fn(() => chain),
			where: vi.fn(() => chain),
			orderBy: vi.fn(() => chain),
			limit: vi.fn(() => chain),
		};
		Object.defineProperty(chain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				rows().then(onFulfilled),
		});
		const insertValues = vi.fn((_values: Record<string, unknown>) => ({
			onConflictDoUpdate: vi.fn().mockResolvedValue(undefined),
		}));
		return {
			mockRows: rows,
			mockSelectChain: chain,
			mockInsertValues: insertValues,
			mockDb: {
				select: vi.fn(() => chain),
				insert: vi.fn(() => ({ values: insertValues })),
			},
		};
	},
);

vi.mock("#/db/index", () => ({ db: mockDb }));

import {
	aggregateRows,
	materializeSnapshot,
	parseWidgetQueryConfig,
	readSnapshot,
	runWidgetQuery,
} from "#/services/report/report.server";

const dataset = {
	id: "dataset-1",
	code: "expense_summary",
	name: "报销汇总",
	primaryFormCode: "expense",
	fields: [{ key: "total_amount" }, { key: "dept" }],
	joins: [],
} as never;

function widget(config: Record<string, unknown>) {
	return {
		id: "widget-1",
		datasetId: "dataset-1",
		name: "按部门",
		config,
	} as never;
}

describe("parseWidgetQueryConfig", () => {
	it("提取合法的分组与指标", () => {
		const config = parseWidgetQueryConfig({
			groupBy: [{ field: "dept" }],
			measures: [{ field: "total_amount", agg: "sum" }],
		});
		expect(config.groupBy).toEqual([{ field: "dept" }]);
		expect(config.measures?.[0]?.agg).toBe("sum");
	});

	it("config 非法时归为空口径（不抛错、不盲转）", () => {
		expect(parseWidgetQueryConfig({ groupBy: "dept" })).toEqual({});
		expect(parseWidgetQueryConfig(null)).toEqual({});
	});

	it("未知键被忽略", () => {
		const config = parseWidgetQueryConfig({ type: "bar", measures: [] });
		expect(config).toEqual({ groupBy: undefined, measures: [] });
	});
});

describe("aggregateRows", () => {
	it("无维度时汇总为单行", () => {
		const payload = aggregateRows([{ total_amount: 2 }, { total_amount: 3 }], {
			measures: [{ field: "total_amount", agg: "sum" }],
		});
		expect(payload.rows).toHaveLength(1);
		expect(payload.rows[0]?.total_amount_sum).toBe(5);
	});

	it("按维度分组，组内聚合", () => {
		const payload = aggregateRows(
			[
				{ dept: "研发", total_amount: 2 },
				{ dept: "研发", total_amount: 3 },
				{ dept: "财务", total_amount: 7 },
			],
			{
				groupBy: [{ field: "dept" }],
				measures: [{ field: "total_amount", agg: "sum" }],
			},
		);
		expect(payload.rows).toHaveLength(2);
		expect(payload.columns.map((column) => column.key)).toContain("dept");
	});

	it("缺省指标为计数", () => {
		const payload = aggregateRows([{ a: 1 }, { a: 2 }], {});
		expect(payload.rows).toHaveLength(1);
		expect(Object.values(payload.rows[0] ?? {})).toContain(2);
	});
});

describe("materializeSnapshot", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("写入的键包含组件 id，冲突目标同样按组件判定", async () => {
		// 第一次查询取主表单定义 id，第二次返回数据集扁平行
		mockRows
			.mockResolvedValueOnce([{ id: "def-1" }])
			.mockResolvedValueOnce([{ total_amount: 4 }, { total_amount: 6 }]);

		const count = await materializeSnapshot({
			dataset,
			widget: widget({ measures: [{ field: "total_amount", agg: "sum" }] }),
			periodKey: "2026-12",
			scopeResolver: async () => ({ kind: "all" }),
		});

		expect(count).toBe(1);
		const values = mockInsertValues.mock.calls[0]?.[0] as {
			widgetId: string;
			periodKey: string;
			payload: { rows: Array<Record<string, unknown>> };
		};
		expect(values.widgetId).toBe("widget-1");
		expect(values.periodKey).toBe("2026-12");
		expect(values.payload.rows[0]?.total_amount_sum).toBe(10);
	});
});

describe("readSnapshot", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("命中时返回 payload", async () => {
		mockRows.mockResolvedValueOnce([
			{ payload: { columns: [], rows: [], generatedAt: "x" } },
		]);
		const payload = await readSnapshot("dataset-1", "2026-12", "widget-1");
		expect(payload?.generatedAt).toBe("x");
	});

	it("未命中返回 null", async () => {
		expect(await readSnapshot("dataset-1", "2026-12", "widget-1")).toBeNull();
	});
});

describe("runWidgetQuery", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("periodKey + 快照命中时直接返回快照，不回退明细查询", async () => {
		mockRows.mockResolvedValueOnce([
			{
				payload: {
					columns: [{ key: "total_amount", kind: "measure" }],
					rows: [{ total_amount: 99 }],
					generatedAt: "snapshot",
				},
			},
		]);

		const payload = await runWidgetQuery({
			dataset,
			widget: widget({ measures: [{ field: "total_amount", agg: "sum" }] }),
			scopeResolver: async () => ({ kind: "all" }),
			periodKey: "2026-12",
		});

		expect(payload.generatedAt).toBe("snapshot");
		// 仅一次 select（读快照）；命中后不应再查数据集
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("preferSnapshot=false 时无条件走实时查询", async () => {
		const payload = await runWidgetQuery({
			dataset,
			widget: widget({ measures: [{ field: "total_amount", agg: "sum" }] }),
			scopeResolver: async () => ({ kind: "all" }),
			periodKey: "2026-12",
			preferSnapshot: false,
		});

		expect(payload.rows).toEqual([{ total_amount_sum: null }]);
		expect(mockDb.select).toHaveBeenCalled();
	});

	it("未传 periodKey 时走实时查询", async () => {
		const payload = await runWidgetQuery({
			dataset,
			widget: widget({}),
			scopeResolver: async () => ({ kind: "all" }),
		});
		expect(payload.rows).toEqual([{ __id_count: 0 }]);
		expect(mockSelectChain.from).toHaveBeenCalled();
	});
});
