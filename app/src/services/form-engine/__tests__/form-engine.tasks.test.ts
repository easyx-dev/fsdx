/**
 * 报表快照定时任务：聚合口径属组件，任务必须按组件逐个物化
 *
 * 重点断言：① 每个组件各调用一次物化；② 组件读取失败只跳过该数据集；
 * ③ 单个组件物化失败不中断其余组件。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockListDatasets, mockListWidgets, mockMaterialize, mockLogger } =
	vi.hoisted(() => ({
		mockListDatasets: vi.fn(),
		mockListWidgets: vi.fn(),
		mockMaterialize: vi.fn(),
		mockLogger: {
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
			debug: vi.fn(),
		},
	}));

vi.mock("#/services/report/report.server", () => ({
	listReportDatasets: mockListDatasets,
	listReportWidgets: mockListWidgets,
	materializeSnapshot: mockMaterialize,
}));
vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));
vi.mock("#/db/index", () => ({ db: { select: vi.fn() } }));

import { refreshReportSnapshots } from "../form-engine.tasks.server";

describe("refreshReportSnapshots", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockMaterialize.mockResolvedValue(0);
	});

	it("同一数据集的两个组件各物化一次", async () => {
		mockListDatasets.mockResolvedValue([{ id: "d1", code: "expense" }]);
		mockListWidgets.mockResolvedValue([
			{ id: "w1", name: "按部门" },
			{ id: "w2", name: "合计" },
		]);

		const count = await refreshReportSnapshots();

		expect(count).toBe(2);
		expect(mockMaterialize).toHaveBeenCalledTimes(2);
		expect(mockMaterialize.mock.calls.map((call) => call[0].widget.id)).toEqual(
			["w1", "w2"],
		);
	});

	it("组件列表读取失败只跳过该数据集", async () => {
		mockListDatasets.mockResolvedValue([
			{ id: "d1", code: "bad" },
			{ id: "d2", code: "good" },
		]);
		mockListWidgets
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValueOnce([{ id: "w1", name: "合计" }]);

		const count = await refreshReportSnapshots();

		expect(count).toBe(1);
		expect(mockLogger.warn).toHaveBeenCalledTimes(1);
	});

	it("单个组件物化失败不中断其余组件", async () => {
		mockListDatasets.mockResolvedValue([{ id: "d1", code: "expense" }]);
		mockListWidgets.mockResolvedValue([
			{ id: "w1", name: "坏组件" },
			{ id: "w2", name: "好组件" },
		]);
		mockMaterialize
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValueOnce(1);

		const count = await refreshReportSnapshots();

		expect(count).toBe(1);
		expect(mockLogger.warn).toHaveBeenCalledTimes(1);
		expect(mockLogger.info).toHaveBeenCalledTimes(1);
	});
});
