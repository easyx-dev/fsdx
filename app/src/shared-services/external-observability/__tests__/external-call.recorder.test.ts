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
	executeAndRecord,
	recordExternalCall,
	recordExternalCallAsync,
	recordFailure,
	runExternalCall,
	startTrace,
} from "#/shared-services/external-observability/external-call.recorder";
import {
	observeExternalStream,
	toRecordInput,
} from "#/shared-services/external-observability/external-call.stream.server";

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

/** recordFailure 需要的调用骨架（callId / policy / options 已定） */
function failureBase(overrides: Record<string, unknown> = {}) {
	return {
		callId: "c-1",
		options: { system: "demo", operation: "demo.op", replay: { mode: "http" } },
		policy: {
			...DEFAULT_EXTERNAL_TARGET_POLICY,
			code: "demo",
			maxAttempts: 3,
		},
		startedAt: new Date(),
		attemptCount: 1,
		...overrides,
	} as never;
}

describe("executeAndRecord", () => {
	it("执行成功时落 success 记录并返回执行体结果", async () => {
		const result = await executeAndRecord(
			{ system: "demo", operation: "demo.op" },
			async () => ({ result: { ok: true }, httpStatus: 200 }),
		);

		expect(result).toEqual({ ok: true });
		expect(callRows()[0]).toMatchObject({ status: "success", httpStatus: 200 });
	});

	it("执行体抛错时原样抛出且落失败记录", async () => {
		const failure = new Error("fetch failed");

		await expect(
			executeAndRecord({ system: "demo", operation: "demo.op" }, async () => {
				throw failure;
			}),
		).rejects.toThrow("fetch failed");

		expect(callRows()[0]).toMatchObject({
			status: "dead",
			errorKind: "network",
		});
	});

	it("主动取消记为 canceled 而非失败", async () => {
		const abortError = new Error("aborted");
		abortError.name = "AbortError";

		await expect(
			executeAndRecord({ system: "demo", operation: "demo.op" }, async () => {
				throw abortError;
			}),
		).rejects.toThrow("aborted");

		expect(callRows()[0]).toMatchObject({ status: "canceled" });
	});

	it("interpret 判为失败（已拿到响应）时落失败记录但不抛出", async () => {
		const result = await executeAndRecord(
			{
				system: "demo",
				operation: "demo.op",
				replay: { mode: "http" },
			},
			async () => ({ result: "body", httpStatus: 503 }),
			(outcome) => ({
				ok: false,
				errorKind: "http_5xx",
				error: `HTTP ${outcome.httpStatus}`,
			}),
		);

		expect(result).toBe("body");
		expect(callRows()[0]).toMatchObject({
			status: "failed",
			errorKind: "http_5xx",
			lastError: "HTTP 503",
		});
		expect(attemptRows()[0]).toMatchObject({ status: "failed" });
	});

	it("interpret 判失败且不可重试（replay none）时直接进终态", async () => {
		await executeAndRecord(
			{ system: "demo", operation: "demo.op", replay: { mode: "none" } },
			async () => ({ result: "body", httpStatus: 400 }),
			() => ({ ok: false, errorKind: "http_4xx", error: "bad request" }),
		);

		expect(callRows()[0]).toMatchObject({ status: "dead" });
	});

	it("interpret 通过时按成功落库", async () => {
		await executeAndRecord(
			{ system: "demo", operation: "demo.op" },
			async () => ({ result: "body", httpStatus: 200 }),
			() => ({ ok: true }),
		);

		expect(callRows()[0]).toMatchObject({ status: "success" });
	});

	it("向链路汇报一次最终状态（成功 / 失败各一次）", async () => {
		const reportCall = vi.fn();

		await runWithExternalCallContext({ reportCall }, async () => {
			await executeAndRecord(
				{ system: "demo", operation: "demo.op" },
				async () => ({ result: 1 }),
			);
		});
		expect(reportCall).toHaveBeenCalledWith("success");

		reportCall.mockClear();
		await runWithExternalCallContext({ reportCall }, async () => {
			await expect(
				executeAndRecord({ system: "demo", operation: "demo.op" }, async () => {
					throw new Error("fetch failed");
				}),
			).rejects.toThrow();
		});
		expect(reportCall).toHaveBeenCalledWith("failed");
	});

	it("执行体在链路上下文中运行，可读到本次调用身份", async () => {
		let observed: { callId?: string; traceparent?: string } = {};

		await runWithExternalCallContext({ traceKey: "a".repeat(32) }, async () => {
			await executeAndRecord(
				{ system: "demo", operation: "demo.op" },
				async (ctx) => {
					observed = { callId: ctx.callId, traceparent: ctx.traceparent };
					return { result: 1 };
				},
			);
		});

		expect(observed.callId).toBeTruthy();
		expect(observed.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
	});
});

describe("recordFailure", () => {
	it("网络错误且声明了重放方式时排入重试队列", () => {
		recordFailure(failureBase(), new Error("fetch failed"));

		expect(callRows()[0]).toMatchObject({
			status: "failed",
			errorKind: "network",
		});
		expect(callRows()[0].nextRetryAt).toBeInstanceOf(Date);
	});

	it("未声明重放方式时直接进终态（不可重试）", () => {
		recordFailure(
			failureBase({
				options: {
					system: "demo",
					operation: "demo.op",
					replay: { mode: "none" },
				},
			}),
			new Error("fetch failed"),
		);

		expect(callRows()[0]).toMatchObject({ status: "dead" });
		expect(callRows()[0].nextRetryAt).toBeNull();
	});

	it("尝试次数用尽后进终态", () => {
		recordFailure(failureBase({ attemptCount: 3 }), new Error("fetch failed"));

		expect(callRows()[0]).toMatchObject({ status: "dead" });
	});

	it("上游 Retry-After 被读入并影响退避", () => {
		const err = Object.assign(new Error("too many requests"), {
			retryAfterSeconds: 120,
		});

		recordFailure(failureBase(), err);

		expect(callRows()[0]).toMatchObject({ retryAfterSeconds: 120 });
	});

	it("HTTP 状态码归因到对应 errorKind", () => {
		const err = Object.assign(new Error("upstream error"), { status: 503 });

		recordFailure(failureBase(), err);

		expect(callRows()[0]).toMatchObject({ errorKind: "http_5xx" });
	});

	it("主动取消记为 canceled，不计失败率", () => {
		const abortError = new Error("user aborted");
		abortError.name = "AbortError";

		recordFailure(failureBase(), abortError);

		expect(callRows()[0]).toMatchObject({ status: "canceled" });
	});

	it("非 Error 抛出物也能归因并保留文案", () => {
		recordFailure(failureBase(), "字符串异常");

		expect(callRows()[0].lastError).toBe("字符串异常");
	});
});

describe("toRecordInput", () => {
	const options = { system: "demo", operation: "demo.op" };

	it("成功结果映射为 success，且不带错误文案", () => {
		const input = toRecordInput(options, {
			ok: true,
			durationMs: 42,
			httpStatus: 200,
			responseBody: { ok: true },
		});

		expect(input).toMatchObject({
			system: "demo",
			operation: "demo.op",
			success: true,
			duration: 42,
			status: 200,
			responseBody: { ok: true },
		});
		expect(input.error).toBeUndefined();
	});

	it("失败结果保留错误文案", () => {
		const input = toRecordInput(options, {
			ok: false,
			durationMs: 3,
			error: "连接被拒绝",
		});

		expect(input).toMatchObject({ success: false, error: "连接被拒绝" });
	});

	it("失败但未给错误文案时回落到默认说明", () => {
		const input = toRecordInput(options, { ok: false, durationMs: 1 });

		expect(input.error).toBe("调用失败");
	});

	it("保留调用描述里的 system / operation / replay 声明", () => {
		const input = toRecordInput(
			{
				system: "push.email",
				operation: "push.send",
				replay: { mode: "handler", key: "delivery-1" },
				capture: "full",
			},
			{ ok: true, durationMs: 1 },
		);

		expect(input).toMatchObject({
			system: "push.email",
			operation: "push.send",
			replay: { mode: "handler", key: "delivery-1" },
			capture: "full",
		});
	});

	it("产出可直接交给 recordExternalCallAsync 的入参（含耗时与状态码）", async () => {
		const input = toRecordInput(options, {
			ok: false,
			durationMs: 15,
			httpStatus: 503,
			error: "上游不可用",
		});

		await recordExternalCallAsync(input);

		expect(callRows()[0]).toMatchObject({
			status: "dead",
			httpStatus: 503,
			durationMs: 15,
		});
	});
});
