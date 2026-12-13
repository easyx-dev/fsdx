/**
 * 门户报表只读入口：清单 / 仪表盘实时运行 / 数据集预览
 *
 * 关键约束：门户一律实时口径（`preferSnapshot: false`），且数据范围解析器
 * 对每个表单编码按 fail-closed 兜底——定义缺失时不得放行全量。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockListDashboards,
	mockListDatasets,
	mockRunDashboard,
	mockRunDatasetRows,
	mockDatasetByCode,
	mockDashboardByCode,
	mockDefinitionByCode,
	mockActor,
	mockDataScope,
} = vi.hoisted(() => ({
	mockListDashboards: vi.fn(),
	mockListDatasets: vi.fn(),
	mockRunDashboard: vi.fn(),
	mockRunDatasetRows: vi.fn(),
	mockDatasetByCode: vi.fn(),
	mockDashboardByCode: vi.fn(),
	mockDefinitionByCode: vi.fn(),
	mockActor: vi.fn(),
	mockDataScope: vi.fn(),
}));

vi.mock("../report.server", () => ({
	listReportDashboards: mockListDashboards,
	listReportDatasets: mockListDatasets,
	runDashboard: mockRunDashboard,
	runDatasetRows: mockRunDatasetRows,
	getReportDatasetByCode: mockDatasetByCode,
	getReportDashboardByCode: mockDashboardByCode,
}));
vi.mock("../../form-engine/form-definition.server", () => ({
	getFormDefinitionByCode: mockDefinitionByCode,
}));
vi.mock("../../form-engine/form-portal.server", () => ({
	resolveClientFormActor: mockActor,
}));
vi.mock("../../form-engine/form-permission.server", () => ({
	resolveDataScope: mockDataScope,
}));

import {
	listPortalReports,
	previewPortalDataset,
	runPortalDashboard,
} from "../report-portal.server";

describe("listPortalReports", () => {
	beforeEach(() => vi.clearAllMocks());

	it("只暴露仪表盘与数据集的编码与名称", async () => {
		mockListDashboards.mockResolvedValue([
			{ code: "board", name: "看板", widgets: [], internal: "x" },
		]);
		mockListDatasets.mockResolvedValue([
			{ code: "ds", name: "数据集", description: "说明", raw: 1 },
		]);

		const result = await listPortalReports();

		expect(result.dashboards).toEqual([{ code: "board", name: "看板" }]);
		expect(result.datasets).toEqual([
			{ code: "ds", name: "数据集", description: "说明" },
		]);
	});
});

describe("runPortalDashboard", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockActor.mockResolvedValue({ userId: "u1", roleIds: ["r1"] });
		mockDataScope.mockResolvedValue({ kind: "all" });
		mockRunDashboard.mockResolvedValue([]);
	});

	it("仪表盘不存在时报错", async () => {
		mockDashboardByCode.mockResolvedValue(null);
		await expect(
			runPortalDashboard({ code: "nope", userId: "u1" }),
		).rejects.toThrow(/仪表盘不存在/);
	});

	it("强制实时口径，并按表单编码解析数据范围", async () => {
		mockDashboardByCode.mockResolvedValue({ id: "b1", widgets: [] });
		mockDefinitionByCode.mockResolvedValue({ id: "def-1", schema: {} });

		await runPortalDashboard({ code: "board", userId: "u1" });

		const args = mockRunDashboard.mock.calls[0]?.[0] as {
			preferSnapshot: boolean;
			scopeResolver: (code: string) => Promise<unknown>;
		};
		expect(args.preferSnapshot).toBe(false);
		expect(await args.scopeResolver("expense")).toEqual({ kind: "all" });
		expect(mockDataScope).toHaveBeenCalledWith(
			expect.objectContaining({ definitionId: "def-1" }),
		);
	});

	it("定义缺失时数据范围 fail-closed（不放行全量）", async () => {
		mockDashboardByCode.mockResolvedValue({ id: "b1", widgets: [] });
		mockDefinitionByCode.mockResolvedValue(null);

		await runPortalDashboard({ code: "board", userId: "u1" });

		const args = mockRunDashboard.mock.calls[0]?.[0] as {
			scopeResolver: (code: string) => Promise<unknown>;
		};
		expect(await args.scopeResolver("missing")).toEqual({
			kind: "anyOf",
			clauses: [],
		});
		expect(mockDataScope).not.toHaveBeenCalled();
	});

	it("同一表单编码只解析一次范围", async () => {
		mockDashboardByCode.mockResolvedValue({ id: "b1", widgets: [] });
		mockDefinitionByCode.mockResolvedValue({ id: "def-1", schema: {} });

		await runPortalDashboard({ code: "board", userId: "u1" });
		const { scopeResolver } = (mockRunDashboard.mock.calls[0]?.[0] ?? {}) as {
			scopeResolver: (code: string) => Promise<unknown>;
		};
		await scopeResolver("expense");
		await scopeResolver("expense");

		expect(mockDefinitionByCode).toHaveBeenCalledTimes(1);
	});
});

describe("previewPortalDataset", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockActor.mockResolvedValue({ userId: "u1", roleIds: [] });
		mockDataScope.mockResolvedValue({ kind: "anyOf", clauses: [] });
		mockRunDatasetRows.mockResolvedValue([{ amount: 1 }]);
	});

	it("数据集不存在时报错", async () => {
		mockDatasetByCode.mockResolvedValue(null);
		await expect(
			previewPortalDataset({ code: "nope", userId: "u1" }),
		).rejects.toThrow(/数据集不存在/);
	});

	it("默认取前 50 行，并叠加数据范围", async () => {
		mockDatasetByCode.mockResolvedValue({
			id: "d1",
			primaryFormCode: "expense",
		});
		mockDefinitionByCode.mockResolvedValue({ id: "def-1", schema: {} });

		const rows = await previewPortalDataset({ code: "ds", userId: "u1" });

		expect(rows).toEqual([{ amount: 1 }]);
		expect(mockRunDatasetRows).toHaveBeenCalledWith(
			expect.objectContaining({ limit: 50 }),
		);
	});
});
