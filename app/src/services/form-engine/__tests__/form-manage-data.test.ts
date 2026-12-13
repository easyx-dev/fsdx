/**
 * 表单数据管理（管理视角）服务层：编排正确性
 *
 * 这些能力此前散落在 SFn handler 里，测试重点在「数据范围一定被叠加」与
 * 「草稿 / 提交两条分支各自触发的钩子」——它们都是越权与漏钩子的高风险点。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockGetDefinition,
	mockActor,
	mockDataScope,
	mockFieldAccess,
	mockListInstances,
	mockListForExport,
	mockAggregate,
	mockDerived,
	mockBlank,
	mockSaveDraft,
	mockSubmit,
	mockGetInstance,
	mockRevise,
	mockHook,
	mockViews,
} = vi.hoisted(() => ({
	mockGetDefinition: vi.fn(),
	mockActor: vi.fn(),
	mockDataScope: vi.fn(),
	mockFieldAccess: vi.fn(),
	mockListInstances: vi.fn(),
	mockListForExport: vi.fn(),
	mockAggregate: vi.fn(),
	mockDerived: vi.fn(),
	mockBlank: vi.fn(),
	mockSaveDraft: vi.fn(),
	mockSubmit: vi.fn(),
	mockGetInstance: vi.fn(),
	mockRevise: vi.fn(),
	mockHook: vi.fn(),
	mockViews: vi.fn(),
}));

vi.mock("../form-definition.server", () => ({
	getFormDefinition: mockGetDefinition,
}));
vi.mock("../form-portal.server", () => ({
	resolveClientFormActor: mockActor,
}));
vi.mock("../form-permission.server", () => ({
	resolveDataScope: mockDataScope,
	resolveFieldAccessMap: mockFieldAccess,
}));
vi.mock("../form-query.server", () => ({
	listFormInstances: mockListInstances,
	listFormInstancesForExport: mockListForExport,
	aggregateFormInstances: mockAggregate,
}));
vi.mock("../form-derived.server", () => ({
	resolveDerivedValues: mockDerived,
}));
vi.mock("../form-instance.server", () => ({
	blankInstanceData: mockBlank,
	getFormInstance: mockGetInstance,
	reviseFormInstance: mockRevise,
	saveFormInstanceDraft: mockSaveDraft,
	submitFormInstance: mockSubmit,
}));
vi.mock("../form-hooks.server", () => ({
	handleInstanceSubmitted: mockHook,
}));
vi.mock("../form-view.server", () => ({
	listFormDataViews: mockViews,
}));

import {
	exportManageInstances,
	getManageDataInit,
	listManageInstances,
	runManageAnalytics,
	submitManageInstance,
} from "../form-manage-data.server";

const definition = {
	id: "def-1",
	name: "报销",
	schema: { version: 1, fields: [] },
};

const actor = {
	userId: "u1",
	roleIds: ["role-1"],
	primaryDeptId: "dept-1",
	leaderId: "u0",
};

describe("getManageDataInit", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetDefinition.mockResolvedValue(definition);
		mockActor.mockResolvedValue(actor);
		mockFieldAccess.mockResolvedValue({ amount: "write" });
		mockViews.mockResolvedValue([]);
		mockBlank.mockReturnValue({ amount: null });
	});

	it("返回定义 / 空白数据 / 字段权限 / 视图", async () => {
		const result = await getManageDataInit({
			definitionId: "def-1",
			userId: "u1",
		});
		expect(result.definition).toBe(definition);
		expect(result.blankData).toEqual({ amount: null });
		expect(result.fieldAccess).toEqual({ amount: "write" });
		expect(mockFieldAccess).toHaveBeenCalledWith({
			definitionId: "def-1",
			roleIds: ["role-1"],
		});
	});

	it("定义不存在时报错", async () => {
		mockGetDefinition.mockResolvedValue(null);
		await expect(
			getManageDataInit({ definitionId: "missing", userId: "u1" }),
		).rejects.toThrow(/表单不存在/);
	});
});

describe("listManageInstances", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetDefinition.mockResolvedValue(definition);
		mockActor.mockResolvedValue(actor);
		mockDataScope.mockResolvedValue({ kind: "anyOf", clauses: [] });
		mockListInstances.mockResolvedValue({
			records: [{ id: "i1", data: { amount: 10 } }],
			total: 1,
			page: 1,
			pageSize: 20,
		});
		mockDerived.mockResolvedValue([{ net: 8 }]);
	});

	it("查询时叠加数据范围，并把派生值合并进 data", async () => {
		const result = await listManageInstances({
			definitionId: "def-1",
			userId: "u1",
		});

		expect(mockListInstances).toHaveBeenCalledWith(
			expect.objectContaining({ dataScope: { kind: "anyOf", clauses: [] } }),
		);
		expect(result.records[0]?.data).toEqual({ amount: 10, net: 8 });
	});
});

describe("exportManageInstances", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetDefinition.mockResolvedValue(definition);
		mockActor.mockResolvedValue(actor);
		mockDataScope.mockResolvedValue({ kind: "all" });
		mockFieldAccess.mockResolvedValue({ secret: "hidden", amount: "write" });
		mockListForExport.mockResolvedValue([{ id: "i1", data: { amount: 10 } }]);
	});

	it("导出同样叠加数据范围，并给出 hidden 字段清单", async () => {
		const result = await exportManageInstances({
			definitionId: "def-1",
			userId: "u1",
		});

		expect(mockListForExport).toHaveBeenCalledWith(
			expect.objectContaining({ dataScope: { kind: "all" } }),
		);
		expect(result.hiddenFields).toEqual(["secret"]);
		expect(result.records).toHaveLength(1);
	});
});

describe("runManageAnalytics", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetDefinition.mockResolvedValue(definition);
		mockActor.mockResolvedValue(actor);
		mockDataScope.mockResolvedValue({ kind: "all" });
		mockAggregate.mockResolvedValue({ columns: [], rows: [] });
	});

	it("聚合查询叠加数据范围", async () => {
		const result = await runManageAnalytics({
			definitionId: "def-1",
			query: {},
			userId: "u1",
		});

		expect(mockAggregate).toHaveBeenCalledWith(
			expect.objectContaining({ dataScope: { kind: "all" } }),
		);
		expect(result.rows).toEqual([]);
	});
});

describe("submitManageInstance", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockGetDefinition.mockResolvedValue(definition);
		mockActor.mockResolvedValue(actor);
		mockFieldAccess.mockResolvedValue({ amount: "write" });
		mockSaveDraft.mockResolvedValue({ id: "i1", status: "draft" });
		mockSubmit.mockResolvedValue({
			id: "i2",
			status: "submitted",
			schemaSnapshot: definition.schema,
		});
		mockRevise.mockResolvedValue({
			id: "i2",
			status: "submitted",
			schemaSnapshot: definition.schema,
		});
		mockHook.mockResolvedValue(undefined);
	});

	it("draft 分支只写草稿，不触发提交钩子", async () => {
		const record = await submitManageInstance({
			definitionId: "def-1",
			data: { amount: 1 },
			status: "draft",
			userId: "u1",
		});

		expect(record.id).toBe("i1");
		expect(mockSaveDraft).toHaveBeenCalledTimes(1);
		expect(mockSubmit).not.toHaveBeenCalled();
		expect(mockHook).not.toHaveBeenCalled();
	});

	it("submitted 新建时触发 on_create 钩子，提交人取当前用户", async () => {
		const record = await submitManageInstance({
			definitionId: "def-1",
			data: { amount: 1 },
			status: "submitted",
			userId: "u1",
		});

		expect(record.id).toBe("i2");
		expect(mockSubmit).toHaveBeenCalledWith(
			expect.objectContaining({ definitionId: "def-1" }),
			{ userId: "u1", kind: "client" },
			expect.objectContaining({
				person: { userId: "u1", deptId: "dept-1", leaderId: "u0" },
			}),
		);
		expect(mockHook).toHaveBeenCalledWith(
			expect.objectContaining({ trigger: "on_create", actor }),
		);
	});

	it("已提交实例修改走修订，不重新提交、不重复触发审批钩子", async () => {
		mockGetInstance.mockResolvedValue({ id: "i2", status: "submitted" });
		const record = await submitManageInstance({
			definitionId: "def-1",
			id: "i2",
			data: { amount: 1 },
			status: "submitted",
			userId: "u1",
		});

		expect(record.id).toBe("i2");
		expect(mockRevise).toHaveBeenCalledTimes(1);
		expect(mockSubmit).not.toHaveBeenCalled();
		expect(mockHook).not.toHaveBeenCalled();
	});
});
