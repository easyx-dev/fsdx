/**
 * 记录行装配与埋点测试：采集级别下沉、失败终态判定、埋点失败不外溢
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockInc, mockObserve, mockLogger } = vi.hoisted(() => ({
	mockInc: vi.fn(),
	mockObserve: vi.fn(),
	mockLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: mockInc },
	externalCallDurationSeconds: { observe: mockObserve },
	externalCallAttemptsTotal: { inc: mockInc },
	externalCallFailuresTotal: { inc: mockInc },
}));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: vi.fn(),
	flushExternalCalls: vi.fn().mockResolvedValue(undefined),
	shutdownExternalCallWriter: vi.fn(),
}));

import { DEFAULT_EXTERNAL_TARGET_POLICY } from "#/constants/external-call";
import {
	buildCallRow,
	emitCallMetrics,
	resolveCapture,
	resolveFailureOutcome,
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
