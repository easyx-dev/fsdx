/**
 * 记录行装配与埋点测试：采集级别下沉、失败终态判定、埋点失败不外溢
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInc, mockObserve, mockLogger, mockEnqueue } = vi.hoisted(() => ({
	mockInc: vi.fn(),
	mockObserve: vi.fn(),
	mockLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
	mockEnqueue: vi.fn(),
}));

vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: mockInc },
	externalCallDurationSeconds: { observe: mockObserve },
	externalCallAttemptsTotal: { inc: mockInc },
	externalCallFailuresTotal: { inc: mockInc },
}));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: mockEnqueue,
	flushExternalCalls: vi.fn().mockResolvedValue(undefined),
	shutdownExternalCallWriter: vi.fn(),
}));

import {
	DEFAULT_EXTERNAL_TARGET_POLICY,
	EXTERNAL_LEASE_SECONDS,
} from "#/constants/external-call";
import {
	buildAttemptRow,
	buildCallRow,
	emitAttemptMetrics,
	emitCallMetrics,
	leaseDeadline,
	resolveCapture,
	resolveFailureOutcome,
	writeCallCompletion,
} from "#/shared-services/external-observability/external-call.rows";

/** 基础调用入参 */
const options = { system: "demo", operation: "demo.op" };

/** 基础完成入参 */
function completion(overrides: Record<string, unknown> = {}) {
	return {
		callId: "c-1",
		options,
		policy: { ...DEFAULT_EXTERNAL_TARGET_POLICY, code: "demo" },
		startedAt: new Date(),
		status: "success" as const,
		attemptCount: 1,
		durationMs: 10,
		...overrides,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("resolveCapture", () => {
	it("失败时至少升为 meta：排障必需的请求摘要不能被配置关掉", () => {
		const policy = {
			...DEFAULT_EXTERNAL_TARGET_POLICY,
			capture: "none" as const,
		};
		expect(resolveCapture(policy, options, false)).toBe("none");
		expect(resolveCapture(policy, options, true)).toBe("meta");
	});

	it("调用级显式声明优先于档案", () => {
		const policy = {
			...DEFAULT_EXTERNAL_TARGET_POLICY,
			capture: "meta" as const,
		};
		expect(resolveCapture(policy, { ...options, capture: "full" }, false)).toBe(
			"full",
		);
	});
});

describe("buildCallRow", () => {
	it("凭据类请求头与 URL 参数落库前打码", () => {
		const row = buildCallRow(
			completion({
				options: {
					...options,
					method: "POST",
					url: "https://demo.test/api?token=abc&page=1",
					requestHeaders: { authorization: "Bearer x" },
					capture: "full",
				},
			}),
		);

		expect(row.url).not.toContain("token=abc");
		expect(
			(row.requestSnapshot as { headers: Record<string, string> }).headers
				.authorization,
		).toBe("***");
	});

	it("capture=none 时不落快照", () => {
		const row = buildCallRow(
			completion({ options: { ...options, capture: "none" } }),
		);
		expect(row.requestSnapshot).toBeNull();
	});

	it("重放载荷统一包在 { payload } 里（Server Function 序列化要求）", () => {
		const row = buildCallRow(
			completion({
				options: {
					...options,
					replay: { mode: "handler", key: "k", payload: { a: 1 } },
				},
			}),
		);
		expect(row.replayPayload).toEqual({ payload: { a: 1 } });
	});
});

describe("resolveFailureOutcome", () => {
	const policy = {
		...DEFAULT_EXTERNAL_TARGET_POLICY,
		code: "demo",
		maxAttempts: 3,
	};

	it("可重试归因且还有余量时排入重试队列", () => {
		const result = resolveFailureOutcome({
			errorKind: "timeout",
			attemptCount: 1,
			maxAttempts: 3,
			policy,
			replayMode: "handler",
		});
		expect(result.status).toBe("failed");
		expect(result.nextRetryAt).toBeInstanceOf(Date);
	});

	it("声明不可重试时直接进终态", () => {
		const result = resolveFailureOutcome({
			errorKind: "timeout",
			attemptCount: 1,
			maxAttempts: 3,
			policy,
			replayMode: "none",
		});
		expect(result).toEqual({ status: "dead", nextRetryAt: null });
	});

	it("不可重试归因与耗尽次数都进终态", () => {
		expect(
			resolveFailureOutcome({
				errorKind: "auth",
				attemptCount: 1,
				maxAttempts: 3,
				policy,
				replayMode: "http",
			}).status,
		).toBe("dead");
		expect(
			resolveFailureOutcome({
				errorKind: "timeout",
				attemptCount: 3,
				maxAttempts: 3,
				policy,
				replayMode: "http",
			}).status,
		).toBe("dead");
	});
});

describe("emitCallMetrics", () => {
	it("埋点抛错不向外传播（观测故障不得中断业务）", () => {
		mockInc.mockImplementation(() => {
			throw new Error("registry broken");
		});
		expect(() =>
			emitCallMetrics("demo", "demo.op", "success", 12),
		).not.toThrow();
		expect(mockLogger.debug).toHaveBeenCalled();
	});
});

describe("buildAttemptRow", () => {
	it("基本字段落库，可选字段缺省为 null", () => {
		const row = buildAttemptRow({
			callId: "c-1",
			attemptNo: 1,
			trigger: "auto",
			status: "success",
			startedAt: new Date("2026-01-01T00:00:00Z"),
			durationMs: 12,
		});

		expect(row).toMatchObject({
			callId: "c-1",
			attemptNo: 1,
			trigger: "auto",
			status: "success",
			durationMs: 12,
			httpStatus: null,
			errorKind: null,
			error: null,
			responseBody: null,
			operatorId: null,
			operatorName: null,
		});
	});

	it("响应体落库前脱敏并序列化", () => {
		const row = buildAttemptRow({
			callId: "c-1",
			attemptNo: 1,
			trigger: "auto",
			status: "failed",
			startedAt: new Date(),
			durationMs: 1,
			responseBody: { token: "secret-value", ok: false },
		});

		expect(row.responseBody).toContain("ok");
		expect(row.responseBody).not.toContain("secret-value");
	});

	it("错误文案过长时截断", () => {
		const row = buildAttemptRow({
			callId: "c-1",
			attemptNo: 1,
			trigger: "manual",
			status: "failed",
			startedAt: new Date(),
			durationMs: 1,
			error: "x".repeat(20_000),
		});

		expect(row.error!.length).toBeLessThan(20_000);
	});

	it("带操作者时记录操作者身份（手动重试归因）", () => {
		const row = buildAttemptRow({
			callId: "c-1",
			attemptNo: 2,
			trigger: "manual",
			status: "success",
			startedAt: new Date(),
			durationMs: 1,
			operator: { id: "admin-1", name: "管理员" },
		});

		expect(row).toMatchObject({
			operatorId: "admin-1",
			operatorName: "管理员",
		});
	});

	it("响应体为 undefined 时不写入空字符串", () => {
		const row = buildAttemptRow({
			callId: "c-1",
			attemptNo: 1,
			trigger: "auto",
			status: "success",
			startedAt: new Date(),
			durationMs: 1,
			responseBody: undefined,
		});

		expect(row.responseBody).toBeNull();
	});
});

describe("emitAttemptMetrics", () => {
	it("按系统 / 结果 / 触发方式计数", () => {
		emitAttemptMetrics("demo", "failed", "auto");

		expect(mockInc).toHaveBeenCalledWith({
			system: "demo",
			outcome: "failed",
			trigger: "auto",
		});
	});

	it("埋点抛错不向外传播", () => {
		mockInc.mockImplementation(() => {
			throw new Error("registry broken");
		});

		expect(() => emitAttemptMetrics("demo", "success", "manual")).not.toThrow();
		expect(mockLogger.debug).toHaveBeenCalled();
	});
});

describe("writeCallCompletion", () => {
	it("成功调用入队调用行 + 尝试行，并埋两条指标", () => {
		writeCallCompletion(completion());

		const ops = mockEnqueue.mock.calls.map(([op]) => op as { type: string });
		expect(ops.map((op) => op.type)).toEqual(["call", "attempt"]);
		expect(mockInc).toHaveBeenCalledWith({
			system: "demo",
			outcome: "success",
			trigger: "auto",
		});
	});

	it("skipped 步骤不产生尝试记录（根本没发出请求）", () => {
		writeCallCompletion(completion({ status: "skipped" }));

		const ops = mockEnqueue.mock.calls.map(([op]) => op as { type: string });
		expect(ops.map((op) => op.type)).toEqual(["call"]);
	});

	it("取消的调用尝试记为 aborted", () => {
		writeCallCompletion(completion({ status: "canceled" }));

		const attemptOp = mockEnqueue.mock.calls
			.map(([op]) => op as { type: string; row: { status: string } })
			.find((op) => op.type === "attempt");
		expect(attemptOp?.row.status).toBe("aborted");
	});

	it("失败调用尝试记为 failed 且带归因", () => {
		writeCallCompletion(
			completion({
				status: "failed",
				errorKind: "network",
				error: "ECONNRESET",
			}),
		);

		const attemptOp = mockEnqueue.mock.calls
			.map(
				([op]) =>
					op as { type: string; row: { status: string; errorKind?: string } },
			)
			.find((op) => op.type === "attempt");
		expect(attemptOp?.row.status).toBe("failed");
		expect(attemptOp?.row.errorKind).toBe("network");
	});

	it("终态失败记 error 日志，可重试失败记 warn，成功记 debug", () => {
		writeCallCompletion(completion({ status: "dead", errorKind: "http_5xx" }));
		expect(mockLogger.error).toHaveBeenCalled();

		writeCallCompletion(completion({ status: "failed", errorKind: "timeout" }));
		expect(mockLogger.warn).toHaveBeenCalled();

		writeCallCompletion(completion({ status: "success" }));
		expect(mockLogger.debug).toHaveBeenCalled();
	});

	it("手动触发时尝试记录的 trigger 为 manual", () => {
		writeCallCompletion(completion(), "manual");

		const attemptOp = mockEnqueue.mock.calls
			.map(([op]) => op as { type: string; row: { trigger: string } })
			.find((op) => op.type === "attempt");
		expect(attemptOp?.row.trigger).toBe("manual");
	});
});

describe("leaseDeadline", () => {
	it("自起始时刻起顺延租约时长", () => {
		const from = new Date("2026-01-01T00:00:00Z");

		expect(leaseDeadline(from).getTime()).toBe(
			from.getTime() + EXTERNAL_LEASE_SECONDS * 1000,
		);
	});

	it("缺省以当前时刻起算", () => {
		const before = Date.now();

		const deadline = leaseDeadline().getTime();

		expect(deadline).toBeGreaterThanOrEqual(
			before + EXTERNAL_LEASE_SECONDS * 1000,
		);
		expect(deadline).toBeLessThanOrEqual(
			Date.now() + EXTERNAL_LEASE_SECONDS * 1000,
		);
	});

	it("返回 Date 实例（可直接绑定 timestamptz 列）", () => {
		expect(leaseDeadline()).toBeInstanceOf(Date);
	});
});
