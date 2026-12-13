/**
 * 采集入口测试：链路汇总、状态判定、跳过语义、流式收口、事后记录
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockEnqueue, mockFlush, mockPolicy, mockLogger } = vi.hoisted(
	() => {
		const insertChain: any = {
			values: vi.fn(() => Promise.resolve()),
		};
		const deleteChain: any = {
			where: vi.fn(() => Promise.resolve()),
		};
		return {
			mockEnqueue: vi.fn(),
			mockFlush: vi.fn().mockResolvedValue(undefined),
			mockPolicy: vi.fn(),
			mockLogger: {
				debug: vi.fn(),
				info: vi.fn(),
				warn: vi.fn(),
				error: vi.fn(),
			},
			mockDb: {
				insert: vi.fn(() => insertChain),
				delete: vi.fn(() => deleteChain),
			},
		};
	},
);

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: mockEnqueue,
	flushExternalCalls: mockFlush,
	shutdownExternalCallWriter: vi.fn(),
}));
vi.mock("#/shared-services/external-observability/external-call.cache", () => ({
	getExternalTargetPolicy: mockPolicy,
	invalidateExternalTargetPolicy: vi.fn(),
	listEnabledTargetCodes: vi.fn().mockResolvedValue([]),
}));
vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: vi.fn() },
	externalCallDurationSeconds: { observe: vi.fn() },
	externalCallAttemptsTotal: { inc: vi.fn() },
	externalCallFailuresTotal: { inc: vi.fn() },
	externalTracesTotal: { inc: vi.fn() },
	externalCallWriteFailuresTotal: { inc: vi.fn() },
	externalCallRetryQueueDepth: { set: vi.fn() },
}));

import { DEFAULT_EXTERNAL_TARGET_POLICY } from "#/constants/external-call";
import {
	getExternalCallContext,
	runWithExternalCallContext,
	updateExternalCallContext,
} from "#/shared-services/external-observability/external-call.context";
import {
	recordExternalCall,
	recordExternalCallAsync,
	runExternalCall,
	startTrace,
} from "#/shared-services/external-observability/external-call.recorder";
import { observeExternalStream } from "#/shared-services/external-observability/external-call.stream.server";

/** 取入队的调用行 */
function callRows() {
	return mockEnqueue.mock.calls
		.map(([op]) => op)
		.filter((op) => op.type === "call")
		.map((op) => op.row);
}

/** 取入队的尝试行 */
function attemptRows() {
	return mockEnqueue.mock.calls
		.map(([op]) => op)
		.filter((op) => op.type === "attempt")
		.map((op) => op.row);
}

/** 取入队的链汇总 */
function tracePatches() {
	return mockEnqueue.mock.calls
		.map(([op]) => op)
		.filter((op) => op.type === "trace")
		.map((op) => op.patch);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockPolicy.mockResolvedValue({
		...DEFAULT_EXTERNAL_TARGET_POLICY,
		code: "demo",
	});
	mockFlush.mockResolvedValue(undefined);
});

describe("startTrace / scope.call", () => {
	it("成功调用记 success，链汇总为 success", async () => {
		const trace = await startTrace({ source: "demo", name: "demo.single" });
		await trace.call(
			{ system: "demo", operation: "demo.op", replay: { mode: "http" } },
			async () => "done",
		);
		await trace.finish();

		expect(callRows()[0]).toMatchObject({
			system: "demo",
			operation: "demo.op",
			status: "success",
			attemptCount: 1,
			stepIndex: 0,
		});
		expect(attemptRows()[0]).toMatchObject({ status: "success", attemptNo: 1 });
		expect(tracePatches()[0]).toMatchObject({
			status: "success",
			callTotal: 1,
			callSuccess: 1,
			callFailed: 0,
		});
	});

	it("可重试失败排入重试队列（failed + nextRetryAt）", async () => {
		const trace = await startTrace({ source: "demo" });
		await expect(
			trace.call(
				{
					system: "demo",
					operation: "demo.op",
					replay: { mode: "handler", key: "k" },
				},
				async () => {
					throw Object.assign(new Error("boom"), { code: "ECONNRESET" });
				},
			),
		).rejects.toThrow("boom");
		await trace.finish();

		const row = callRows()[0];
		expect(row.status).toBe("failed");
		expect(row.errorKind).toBe("network");
		expect(row.nextRetryAt).toBeInstanceOf(Date);
		expect(tracePatches()[0]).toMatchObject({
			status: "failed",
			callFailed: 1,
		});
	});

	it("声明不可重试（replay.mode=none）时直接进终态", async () => {
		const trace = await startTrace({ source: "demo" });
		await expect(
			trace.call(
				{ system: "demo", operation: "demo.op", replay: { mode: "none" } },
				async () => {
					throw new Error("500 from upstream");
				},
			),
		).rejects.toThrow();
		await trace.finish();

		expect(callRows()[0]).toMatchObject({ status: "dead", nextRetryAt: null });
	});

	it("不可重试归因（鉴权失败）直接进终态", async () => {
		const trace = await startTrace({ source: "demo" });
		await expect(
			trace.call(
				{ system: "demo", operation: "demo.op", replay: { mode: "http" } },
				async () => {
					throw Object.assign(new Error("unauthorized"), { status: 401 });
				},
			),
		).rejects.toThrow();
		await trace.finish();

		expect(callRows()[0]).toMatchObject({ status: "dead", errorKind: "auth" });
	});

	it("主动取消记为 canceled，且不计入链失败", async () => {
		const trace = await startTrace({ source: "demo" });
		const abort = new Error("aborted");
		abort.name = "AbortError";
		await expect(
			trace.call({ system: "demo", operation: "demo.op" }, async () => {
				throw abort;
			}),
		).rejects.toThrow();
		await trace.finish();

		expect(callRows()[0]).toMatchObject({ status: "canceled" });
		expect(tracePatches()[0]).toMatchObject({
			status: "success",
			callFailed: 0,
		});
	});

	it("skip 记录跳过步骤且不产生尝试记录", async () => {
		const trace = await startTrace({ source: "demo" });
		await trace.skip({ system: "demo", operation: "demo.skip" }, "前序失败");
		await trace.finish();

		expect(callRows()[0]).toMatchObject({
			status: "skipped",
			lastError: "前序失败",
		});
		expect(attemptRows()).toHaveLength(0);
		expect(tracePatches()[0]).toMatchObject({
			status: "success",
			callTotal: 1,
		});
	});

	it("部分失败时链状态为 partial", async () => {
		const trace = await startTrace({ source: "demo" });
		await trace.call({ system: "demo", operation: "a" }, async () => "ok");
		await expect(
			trace.call(
				{ system: "demo", operation: "b", replay: { mode: "handler" } },
				async () => {
					throw new Error("timeout");
				},
			),
		).rejects.toThrow();
		await trace.finish();

		expect(tracePatches()[0]).toMatchObject({
			status: "partial",
			callTotal: 2,
			callSuccess: 1,
			callFailed: 1,
		});
	});

	it("链初始行写入失败时降级为无链记录，调用仍被记录", async () => {
		mockDb.insert.mockImplementationOnce(() => {
			throw new Error("db down");
		});
		const trace = await startTrace({ source: "demo" });
		expect(trace.traceId).toBeUndefined();
		await trace.call(
			{ system: "demo", operation: "demo.op" },
			async () => "ok",
		);
		await trace.finish();

		expect(callRows()[0]).toMatchObject({ traceId: null, status: "success" });
		// 无链时不再回写汇总
		expect(tracePatches()).toHaveLength(0);
	});

	it("一步都没发出去的链不落库（删除，而非留 0 步噪声）", async () => {
		const trace = await startTrace({ source: "push", name: "push.send" });
		await trace.finish();

		expect(mockDb.delete).toHaveBeenCalled();
		expect(tracePatches()).toHaveLength(0);
		expect(mockLogger.debug).toHaveBeenCalled();
	});

	it("指标埋点抛错时仍写完链汇总，且不向业务抛", async () => {
		const { externalTracesTotal } = await import("#/shared-services/metrics");
		vi.mocked(externalTracesTotal.inc).mockImplementationOnce(() => {
			throw new Error("registry broken");
		});

		const trace = await startTrace({ source: "demo" });
		await trace.call(
			{ system: "demo", operation: "demo.op" },
			async () => "ok",
		);
		// finish 必须是「不抛错」的：它跑在业务侧的 finally 里，抛出会改写业务结果
		await expect(trace.finish()).resolves.toBeUndefined();

		expect(tracePatches()[0]).toMatchObject({
			status: "success",
			callTotal: 1,
		});
		expect(mockLogger.warn).toHaveBeenCalled();
	});

	it("步骤按声明顺序编号", async () => {
		const trace = await startTrace({ source: "demo" });
		await trace.call({ system: "demo", operation: "a" }, async () => 1);
		await trace.call({ system: "demo", operation: "b" }, async () => 2);
		await trace.finish();

		expect(callRows().map((row) => row.stepIndex)).toEqual([0, 1]);
	});
});

describe("runExternalCall", () => {
	it("无链路上下文时自动开一条单调用链", async () => {
		const result = await runExternalCall(
			{ system: "demo", operation: "demo.op" },
			async () => "value",
		);

		expect(result).toBe("value");
		expect(callRows()[0]).toMatchObject({ status: "success" });
		expect(tracePatches()[0]).toMatchObject({
			status: "success",
			callTotal: 1,
		});
	});
});

describe("recordExternalCallAsync", () => {
	it("事后记录成功调用", async () => {
		await recordExternalCallAsync({
			system: "push.robot",
			operation: "push.delivery",
			success: true,
			duration: 42,
			status: 200,
		});

		expect(callRows()[0]).toMatchObject({
			system: "push.robot",
			operation: "push.delivery",
			status: "success",
			durationMs: 42,
			httpStatus: 200,
		});
	});

	it("fire-and-forget 记录的异常被吃掉（否则会触发进程级未处理拒绝）", async () => {
		mockPolicy.mockRejectedValueOnce(new Error("policy down"));
		// 不 await：异常必须由实现内部 catch
		recordExternalCall({
			system: "push.robot",
			operation: "push.delivery",
			success: true,
			duration: 10,
		});
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(mockLogger.warn).toHaveBeenCalled();
	});

	it("事后记录失败调用：按状态码归因并排入重试", async () => {
		await recordExternalCallAsync({
			system: "push.robot",
			operation: "push.delivery",
			success: false,
			duration: 100,
			status: 503,
			error: "upstream 503",
			replay: { mode: "handler", key: "d-1" },
		});

		const row = callRows()[0];
		expect(row.status).toBe("failed");
		expect(row.errorKind).toBe("http_5xx");
		expect(row.replayKey).toBe("d-1");
	});
});

/** 逐块产出的异步流 */
async function* fromArray<T>(items: T[]): AsyncGenerator<T> {
	for (const item of items) yield item;
}

/** 迭代中途抛错的异步流 */
async function* failing(): AsyncGenerator<number> {
	yield 1;
	throw new Error("上游断流");
}

describe("observeExternalStream", () => {
	it("自然结束记成功并透传全部块", async () => {
		const chunks: number[] = [];
		for await (const chunk of observeExternalStream(fromArray([1, 2]), {
			system: "ai",
			operation: "ai.chat",
			kind: "stream",
		})) {
			chunks.push(chunk);
		}

		expect(chunks).toEqual([1, 2]);
		expect(callRows()[0]).toMatchObject({ status: "success", kind: "stream" });
	});

	it("流内抛错记失败并原样抛出", async () => {
		const consume = async () => {
			for await (const _chunk of observeExternalStream(failing(), {
				system: "ai",
				operation: "ai.chat",
				replay: { mode: "handler" },
			})) {
				// 仅消费
			}
		};

		await expect(consume()).rejects.toThrow("上游断流");
		// 未归类错误不可重试：直接进终态，避免把无意义的重试放大成循环
		expect(callRows()[0]).toMatchObject({
			status: "dead",
			errorKind: "unknown",
		});
	});

	it("消费方提前退出不记录结果（取消不算失败）", async () => {
		for await (const _chunk of observeExternalStream(fromArray([1, 2, 3]), {
			system: "ai",
			operation: "ai.chat",
		})) {
			break;
		}

		expect(callRows()).toHaveLength(0);
	});
});

describe("懒性建链（ensureTrace）", () => {
	it("出站调用前建链，并采用建链后的 traceId 与步骤序号", async () => {
		mockPolicy.mockResolvedValue(DEFAULT_EXTERNAL_TARGET_POLICY);
		let built = false;
		let seenTraceId: string | undefined;

		await runWithExternalCallContext(
			{
				traceKey: "k".repeat(32),
				source: "open-api",
				ensureTrace: async () => {
					if (built) return;
					built = true;
					updateExternalCallContext({
						traceId: "trace-lazy",
						nextStep: () => ({ stepIndex: 7 }),
					});
				},
			},
			async () => {
				const result = await runExternalCall(
					{ system: "demo", operation: "probe" },
					async () => {
						seenTraceId = getExternalCallContext()?.traceId;
						return 1;
					},
				);
				expect(result).toBe(1);
			},
		);

		expect(built).toBe(true);
		expect(seenTraceId).toBe("trace-lazy");
		expect(callRows()[0]).toMatchObject({
			traceId: "trace-lazy",
			stepIndex: 7,
			status: "success",
		});
	});
});
