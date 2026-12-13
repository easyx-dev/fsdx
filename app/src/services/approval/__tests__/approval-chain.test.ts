/**
 * 跨表单编排：规则读写、源主体匹配、触发幂等与失败重试
 *
 * 适配器与实例发起都用替身，数据库用可链式假执行器按队列回放查询结果。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { dbMock, queue, mockAdapter, mockStart, mockLogger } = vi.hoisted(() => {
	const rows: unknown[][] = [];
	const builder: Record<string, unknown> = {};
	for (const method of [
		"from",
		"where",
		"orderBy",
		"limit",
		"innerJoin",
		"for",
		"returning",
		"onConflictDoNothing",
		"values",
		"set",
	]) {
		builder[method] = vi.fn(() => builder);
	}
	Object.defineProperty(builder, "then", {
		value: (resolve: (value: unknown) => unknown) =>
			Promise.resolve(rows.shift() ?? []).then(resolve),
	});
	const make = () => builder;
	return {
		queue: rows,
		dbMock: {
			select: vi.fn(make),
			insert: vi.fn(make),
			update: vi.fn(make),
			delete: vi.fn(make),
		},
		mockAdapter: {
			createSubject: vi.fn() as unknown,
		},
		mockStart: vi.fn(),
		mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
	};
});

vi.mock("#/db/index", () => ({ db: dbMock }));
vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));
vi.mock("../approval-instance.server", () => ({
	startApprovalInstance: mockStart,
}));
vi.mock("../approval-subject.server", () => ({
	ensureApprovalSubjectAdapters: vi.fn(async () => undefined),
	getApprovalSubjectAdapter: vi.fn(() => mockAdapter),
}));

const {
	listApprovalChains,
	upsertApprovalChain,
	deleteApprovalChain,
	runApprovalChains,
	retryFailedChainRuns,
	listChainTargetTypes,
} = await import("../approval-chain.server");

const flowChain = (overrides: Record<string, unknown> = {}) => ({
	id: "chain-1",
	name: "规则",
	description: null,
	sourceSubjectType: "form_instance",
	sourceSubjectId: "form-a",
	triggerResult: "approved",
	targetSubjectType: "form_instance",
	targetSubjectId: "form-b",
	targetFlowId: null,
	bindingKey: "form-b",
	action: { mappings: [{ from: "amount", to: "amount" }] },
	isEnabled: true,
	sortOrder: 0,
	deletedAt: null,
	createdAt: new Date("2026-01-01"),
	updatedAt: new Date("2026-01-01"),
	...overrides,
});

const instanceRow = (overrides: Record<string, unknown> = {}) => ({
	id: "inst-1",
	subjectType: "form_instance",
	subjectId: "form-instance-1",
	result: "approved",
	currentSnapshot: { amount: 42 },
	submitterId: "user-1",
	submitterKind: "client",
	...overrides,
});

describe("approval-chain", () => {
	beforeEach(() => {
		queue.length = 0;
		vi.clearAllMocks();
	});

	describe("listApprovalChains", () => {
		it("映射为视图对象", async () => {
			queue.push([flowChain()]);
			const rows = await listApprovalChains();
			expect(rows).toHaveLength(1);
			expect(rows[0]).toEqual(
				expect.objectContaining({
					id: "chain-1",
					triggerResult: "approved",
					targetSubjectId: "form-b",
					isEnabled: true,
				}),
			);
		});
	});

	describe("upsertApprovalChain", () => {
		it("目标主体不支持创建时拒绝", async () => {
			// 模拟目标主体不支持创建：删掉该方法
			(mockAdapter as { createSubject?: unknown }).createSubject = undefined;
			await expect(
				upsertApprovalChain({
					name: "x",
					sourceSubjectType: "form_instance",
					triggerResult: "approved",
					targetSubjectType: "news",
					action: { mappings: [] },
				}),
			).rejects.toThrow(/不支持创建单据/);
		});

		it("新建返回新 id", async () => {
			mockAdapter.createSubject = vi.fn();
			queue.push([{ id: "new-chain" }]);
			await expect(
				upsertApprovalChain({
					name: "x",
					sourceSubjectType: "form_instance",
					triggerResult: "approved",
					targetSubjectType: "form_instance",
					targetSubjectId: "form-b",
					action: { mappings: [] },
				}),
			).resolves.toBe("new-chain");
		});

		it("带 id 时执行更新并原样返回", async () => {
			mockAdapter.createSubject = vi.fn();
			queue.push([]);
			await expect(
				upsertApprovalChain({
					id: "chain-1",
					name: "改过的规则",
					sourceSubjectType: "form_instance",
					triggerResult: "any",
					targetSubjectType: "form_instance",
					action: { mappings: [] },
				}),
			).resolves.toBe("chain-1");
			expect(dbMock.update).toHaveBeenCalled();
		});
	});

	describe("deleteApprovalChain", () => {
		it("软删除", async () => {
			queue.push([]);
			await deleteApprovalChain("chain-1");
			expect(dbMock.update).toHaveBeenCalled();
		});
	});

	describe("runApprovalChains", () => {
		it("实例不存在时返回 0", async () => {
			queue.push([]);
			await expect(runApprovalChains("inst-x")).resolves.toBe(0);
		});

		it("实例无终态结果时返回 0", async () => {
			queue.push([instanceRow({ result: null })]);
			await expect(runApprovalChains("inst-1")).resolves.toBe(0);
		});

		it("没有命中规则时返回 0", async () => {
			queue.push([instanceRow()]);
			queue.push([]);
			await expect(runApprovalChains("inst-1")).resolves.toBe(0);
		});

		it("成功时创建目标单据并记录运行结果", async () => {
			mockAdapter.createSubject = vi.fn(async () => ({
				subjectId: "target-1",
				snapshot: { title: "目标", values: {}, fields: [] },
			}));
			mockStart.mockResolvedValue({ id: "target-instance" });
			queue.push([instanceRow()]);
			queue.push([flowChain()]);
			queue.push([{ definitionId: "form-a" }]);
			queue.push([{ id: "run-1" }]);
			queue.push([]);

			await expect(runApprovalChains("inst-1")).resolves.toBe(1);
			expect(mockAdapter.createSubject).toHaveBeenCalledWith(
				expect.objectContaining({
					targetKey: "form-b",
					values: { amount: 42 },
					submitterId: "user-1",
				}),
			);
			expect(mockStart).toHaveBeenCalledWith(
				expect.objectContaining({
					subjectType: "form_instance",
					subjectId: "target-1",
					flowId: undefined,
				}),
			);
		});

		it("运行记录已存在（幂等键冲突）时跳过", async () => {
			mockAdapter.createSubject = vi.fn();
			queue.push([instanceRow()]);
			queue.push([flowChain()]);
			queue.push([{ definitionId: "form-a" }]);
			queue.push([]);

			await expect(runApprovalChains("inst-1")).resolves.toBe(0);
			expect(mockAdapter.createSubject).not.toHaveBeenCalled();
		});

		it("创建失败时记录 failed 且不抛错", async () => {
			mockAdapter.createSubject = vi.fn(async () => {
				throw new Error("目标表单校验失败");
			});
			queue.push([instanceRow()]);
			queue.push([flowChain()]);
			queue.push([{ definitionId: "form-a" }]);
			queue.push([{ id: "run-1" }]);
			queue.push([]);

			await expect(runApprovalChains("inst-1")).resolves.toBe(0);
			expect(mockLogger.error).toHaveBeenCalled();
		});

		it("源主体按单据 id 直接命中，不查表单定义", async () => {
			mockAdapter.createSubject = vi.fn(async () => ({
				subjectId: "target-1",
				snapshot: { title: "目标", values: {}, fields: [] },
			}));
			mockStart.mockResolvedValue({ id: "target-instance" });
			queue.push([instanceRow({ subjectId: "form-a" })]);
			queue.push([flowChain()]);
			// 直接命中单据 id 时不需要额外查 definitionId
			queue.push([{ id: "run-1" }]);
			queue.push([]);

			await expect(runApprovalChains("inst-1")).resolves.toBe(1);
		});
	});

	describe("retryFailedChainRuns", () => {
		it("对已有失败记录直接重放：创建目标单据并置为成功", async () => {
			mockAdapter.createSubject = vi.fn(async () => ({
				subjectId: "target-1",
				snapshot: { title: "目标", values: {}, fields: [] },
			}));
			mockStart.mockResolvedValue({ id: "target-instance" });
			queue.push([
				{
					id: "run-1",
					chainId: "chain-1",
					sourceInstanceId: "inst-1",
					attempts: 1,
				},
			]);
			queue.push([flowChain()]);
			queue.push([instanceRow()]);
			queue.push([{ id: "run-1" }]);
			queue.push([]);

			await expect(retryFailedChainRuns()).resolves.toBe(1);
			expect(mockAdapter.createSubject).toHaveBeenCalled();
			expect(mockStart).toHaveBeenCalled();
		});

		it("规则已删除或停用时只累加次数，不重放", async () => {
			mockAdapter.createSubject = vi.fn();
			queue.push([
				{
					id: "run-1",
					chainId: "chain-1",
					sourceInstanceId: "inst-1",
					attempts: 1,
				},
			]);
			queue.push([]);
			queue.push([]);

			await expect(retryFailedChainRuns()).resolves.toBe(0);
			expect(mockAdapter.createSubject).not.toHaveBeenCalled();
		});

		it("源单据没有终态时跳过重放", async () => {
			mockAdapter.createSubject = vi.fn();
			queue.push([
				{
					id: "run-1",
					chainId: "chain-1",
					sourceInstanceId: "inst-1",
					attempts: 1,
				},
			]);
			queue.push([flowChain()]);
			queue.push([instanceRow({ result: null })]);
			queue.push([]);

			await expect(retryFailedChainRuns()).resolves.toBe(0);
			expect(mockAdapter.createSubject).not.toHaveBeenCalled();
		});

		it("没有失败记录时不做事", async () => {
			queue.push([]);
			await expect(retryFailedChainRuns()).resolves.toBe(0);
		});
	});

	describe("listChainTargetTypes", () => {
		it("返回可作为编排目标的主体类型", () => {
			expect(listChainTargetTypes()).toEqual(["form_instance", "external"]);
		});
	});
});
