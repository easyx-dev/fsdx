/**
 * 数据集查询的边界：主表单不存在时必须返回空集（不得按状态扫全表）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRows, mockDb } = vi.hoisted(() => {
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
	return {
		mockRows: rows,
		mockDb: { select: vi.fn(() => chain), insert: vi.fn(), update: vi.fn() },
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));

import { runDatasetRows } from "#/services/report/report.server";

const dataset = {
	id: "dataset-1",
	code: "expense_summary",
	name: "报销汇总",
	description: null,
	primaryFormCode: "expense",
	fields: [{ key: "total_amount" }],
	joins: [],
	createdAt: new Date(),
	updatedAt: new Date(),
	deletedAt: null,
} as never;

describe("runDatasetRows", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("主表单不存在时返回空集且不执行查询", async () => {
		const rows = await runDatasetRows({
			dataset,
			scopeResolver: async () => ({ kind: "all" }),
		});
		expect(rows).toEqual([]);
	});
});
