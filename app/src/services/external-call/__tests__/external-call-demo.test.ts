/**
 * Demo 调试台服务测试：多步链路的 abort/continue 语义、流式放弃、快照回读
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockEnqueue, mockPolicy, mockStartTrace } = vi.hoisted(() => {
	const insertChain: any = { values: vi.fn().mockResolvedValue(undefined) };
	const updateChain: any = {
		set: vi.fn(() => updateChain),
		where: vi.fn(() => Promise.resolve()),
	};
	const selectRows = vi.fn().mockResolvedValue([]);
	const execChain: any = {
		from: vi.fn(() => execChain),
		where: vi.fn(() => execChain),
		limit: vi.fn(() => execChain),
		orderBy: vi.fn(() => execChain),
	};
	Object.defineProperty(execChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			selectRows().then(onFulfilled),
	});
	return {
		mockEnqueue: vi.fn(),
		mockPolicy: vi.fn(),
		mockStartTrace: vi.fn(),
		mockSelectRows: selectRows,
		mockDb: {
			insert: vi.fn(() => insertChain),
			update: vi.fn(() => updateChain),
			select: vi.fn(() => execChain),
		},
	};
});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: mockEnqueue,
	flushExternalCalls: vi.fn().mockResolvedValue(undefined),
	shutdownExternalCallWriter: vi.fn(),
}));
vi.mock("#/shared-services/external-observability/external-call.cache", () => ({
	getExternalTargetPolicy: mockPolicy,
	invalidateExternalTargetPolicy: vi.fn(),
	listEnabledTargetCodes: vi.fn().mockResolvedValue([]),
}));
vi.mock("#/shared-services/logger", () => ({
	logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: vi.fn() },
	externalCallDurationSeconds: { observe: vi.fn() },
	externalCallAttemptsTotal: { inc: vi.fn() },
	externalCallFailuresTotal: { inc: vi.fn() },
	externalTracesTotal: { inc: vi.fn() },
	externalCallWriteFailuresTotal: { inc: vi.fn() },
	externalCallRetryQueueDepth: { set: vi.fn() },
}));
// startTrace 只验证编排语义，链路汇总另有专门测试
vi.mock("#/shared-services/external-observability", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("#/shared-services/external-observability")
		>();
	return {
		...actual,
		startTrace: mockStartTrace,
	};
});

import { DEFAULT_EXTERNAL_TARGET_POLICY } from "#/constants/external-call";
import {
	getDemoSnapshot,
	registerDemoReplayHandler,
	runDemoCall,
	runDemoChain,
	runDemoStream,
} from "#/services/external-call/external-call-demo.server";
import {
	hasReplayHandler,
	resetReplayHandlers,
} from "#/shared-services/external-observability";
import { getObservabilityRegistry } from "#/shared-services/external-observability/external-call.registry";

/** 伪造的链路作用域：exec 直接执行，skip 记账 */
function createFakeScope() {
	const skipped: string[] = [];
	let _stepIndex = 0;
	const scope = {
		traceId: "t-demo",
		traceKey: "k-demo",
		run: async (fn: () => Promise<unknown>) => fn(),
		call: async (_options: unknown, fn: () => Promise<unknown>) => {
			_stepIndex += 1;
			return fn();
		},
		skip: async (options: { operation: string }) => {
			skipped.push(options.operation);
		},
		finish: async () => {},
		skipped,
	};
	return scope;
}

/** 取入队的调用行 */
function callRows() {
	return mockEnqueue.mock.calls
		.map(([op]) => op)
		.filter((op) => op.type === "call")
		.map((op) => op.row);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockPolicy.mockResolvedValue({
		...DEFAULT_EXTERNAL_TARGET_POLICY,
		code: "demo.mock",
		capture: "full",
	});
	mockStartTrace.mockImplementation(async () => createFakeScope());
});

describe("runDemoCall", () => {
	it("成功场景返回 ok 与 callId", async () => {
		const result = await runDemoCall({ outcome: "success" });
		expect(result.ok).toBe(true);
		expect(result.status).toBe(200);
		expect(result.callId).toBeTruthy();
	});

	it("5xx 场景不抛错，但记录为失败", async () => {
		const result = await runDemoCall({ outcome: "http_5xx" });
		expect(result.ok).toBe(false);
		expect(callRows()[0]).toMatchObject({
			status: "failed",
			errorKind: "http_5xx",
		});
	});

	it("网络错误场景由观测层抛出，页面拿到错误说明", async () => {
		const result = await runDemoCall({ outcome: "network" });
		expect(result.ok).toBe(false);
		expect(result.error).toBeTruthy();
	});
});

describe("runDemoChain", () => {
	it("全成功时三步均成功", async () => {
		const result = await runDemoChain({ failAt: 0, failMode: "abort" });
		expect(result.steps.map((step) => step.status)).toEqual([
			"success",
			"success",
			"success",
		]);
		expect(result.failedAt).toBeUndefined();
	});

	it("failMode=abort 时后续步骤记为 skipped（链路代价透明）", async () => {
		const result = await runDemoChain({ failAt: 2, failMode: "abort" });
		expect(result.steps).toEqual([
			{ key: "fetch_token", status: "success" },
			{ key: "query_data", status: "failed" },
			{ key: "push_result", status: "skipped" },
		]);
		expect(result.failedAt).toBe("query_data");
		// 被跳过的步骤不产生调用记录（由 scope.skip 记录）
		expect(callRows()).toHaveLength(2);
	});

	it("failMode=continue 时后续步骤继续执行", async () => {
		const result = await runDemoChain({ failAt: 1, failMode: "continue" });
		expect(result.steps.map((step) => step.status)).toEqual([
			"failed",
			"success",
			"success",
		]);
		expect(callRows()).toHaveLength(3);
	});
});

describe("runDemoStream", () => {
	it("正常结束消费全部块且无错误", async () => {
		const result = await runDemoStream("success");
		expect(result.consumed).toBe(4);
		expect(result.error).toBeUndefined();
	});

	it("流内抛错时把错误带回页面", async () => {
		const result = await runDemoStream("fail");
		expect(result.error).toContain("中断");
	});

	it("消费方放弃时提前退出且不报错", async () => {
		const result = await runDemoStream("abandon");
		expect(result.consumed).toBe(2);
		expect(result.error).toBeUndefined();
	});
});

describe("getDemoSnapshot", () => {
	it("回读调用与尝试记录（含采集级别与脱敏结果）", async () => {
		const selectRows = vi.mocked(mockDb.select);
		// 第一次 select 取调用行，第二次取尝试行
		(
			mockDb.select as unknown as ReturnType<typeof vi.fn>
		).mockImplementationOnce(() => {
			const chain: any = {
				from: () => chain,
				where: () => chain,
				limit: () => chain,
				orderBy: () => chain,
			};
			Object.defineProperty(chain, "then", {
				value: (onFulfilled: (value: unknown) => unknown) =>
					Promise.resolve([
						{
							id: "c-1",
							status: "failed",
							system: "demo.mock",
							operation: "demo.single",
							requestSnapshot: {
								capture: "full",
								headers: { authorization: "***" },
							},
							responseBody: null,
							httpStatus: 500,
							durationMs: 12,
							errorKind: "http_5xx",
						},
					]).then(onFulfilled),
			});
			return chain;
		});
		(
			mockDb.select as unknown as ReturnType<typeof vi.fn>
		).mockImplementationOnce(() => {
			const chain: any = {
				from: () => chain,
				where: () => chain,
				orderBy: () => chain,
			};
			Object.defineProperty(chain, "then", {
				value: (onFulfilled: (value: unknown) => unknown) =>
					Promise.resolve([
						{
							attemptNo: 1,
							trigger: "auto",
							status: "failed",
							httpStatus: 500,
							durationMs: 12,
							errorKind: "http_5xx",
							operatorName: null,
						},
					]).then(onFulfilled),
			});
			return chain;
		});

		const snapshot = await getDemoSnapshot("c-1");
		expect(snapshot.call).toMatchObject({
			id: "c-1",
			capture: "full",
			errorKind: "http_5xx",
		});
		expect(snapshot.attempts[0]).toMatchObject({
			attemptNo: 1,
			trigger: "auto",
		});
		expect(selectRows).toHaveBeenCalled();
	});

	it("没有记录时返回空尝试列表", async () => {
		mockPolicy.mockResolvedValue({
			...DEFAULT_EXTERNAL_TARGET_POLICY,
			code: "demo.mock",
		});
		const snapshot = await getDemoSnapshot();
		expect(snapshot.call).toBeUndefined();
		expect(snapshot.attempts).toEqual([]);
	});
});

describe("registerDemoReplayHandler", () => {
	it("为 demo.mock 注册重放器", () => {
		resetReplayHandlers();
		expect(hasReplayHandler("demo.mock")).toBe(false);

		registerDemoReplayHandler();

		expect(hasReplayHandler("demo.mock")).toBe(true);
	});

	it("重复注册时覆盖同一 system，不累积", () => {
		resetReplayHandlers();
		registerDemoReplayHandler();
		registerDemoReplayHandler();

		expect(getObservabilityRegistry().replayHandlers.size).toBe(1);
	});

	it("重放器只做一次假成功，不写库也不发真实请求", async () => {
		resetReplayHandlers();
		registerDemoReplayHandler();
		const handler = getObservabilityRegistry().replayHandlers.get("demo.mock");

		await expect(
			handler?.({
				callId: "c-demo",
				attemptNo: 2,
				trigger: "manual",
			}),
		).resolves.toBeUndefined();
		expect(mockDb.insert).not.toHaveBeenCalled();
		expect(mockEnqueue).not.toHaveBeenCalled();
	});
});
