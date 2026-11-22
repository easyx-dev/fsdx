/**
 * 错误归因与退避测试：状态码/异常归类、可重试判定、Retry-After 解析、抖动退避
 */
import { describe, expect, it } from "vitest";
import {
	classifyError,
	classifyStatus,
	computeBackoffSeconds,
	isAbortError,
	isRetryable,
	isRetryableStatus,
	parseRetryAfter,
} from "#/shared-services/external-observability/external-call.classify";

/** 构造带 code 的错误（Node 网络错误同形） */
function errorWithCode(code: string): Error {
	const err = new Error(`connect ${code}`);
	(err as Error & { code?: string }).code = code;
	return err;
}

describe("classifyStatus", () => {
	it("按 HTTP 语义归因", () => {
		expect(classifyStatus(200)).toBe("unknown");
		expect(classifyStatus(401)).toBe("auth");
		expect(classifyStatus(403)).toBe("auth");
		expect(classifyStatus(404)).toBe("http_4xx");
		expect(classifyStatus(408)).toBe("timeout");
		expect(classifyStatus(429)).toBe("rate_limit");
		expect(classifyStatus(500)).toBe("http_5xx");
		expect(classifyStatus(503)).toBe("http_5xx");
	});
});

describe("classifyError", () => {
	it("主动取消优先判定", () => {
		const abort = new Error("aborted");
		abort.name = "AbortError";
		expect(classifyError(abort)).toBe("aborted");
		expect(isAbortError(abort)).toBe(true);
	});

	it("错误码归类为超时 / 网络", () => {
		expect(classifyError(errorWithCode("ETIMEDOUT"))).toBe("timeout");
		expect(classifyError(errorWithCode("ECONNRESET"))).toBe("network");
		expect(classifyError(errorWithCode("ENOTFOUND"))).toBe("network");
	});

	it("文案兜底与解析错误", () => {
		expect(classifyError(new Error("request timeout"))).toBe("timeout");
		expect(classifyError(new Error("fetch failed"))).toBe("network");
		expect(classifyError(new SyntaxError("bad json"))).toBe("parse");
		expect(classifyError("plain string")).toBe("unknown");
	});
});

describe("isRetryable / isRetryableStatus", () => {
	it("只有瞬时故障可重试，且支持按系统收窄", () => {
		expect(isRetryable("timeout")).toBe(true);
		expect(isRetryable("rate_limit")).toBe(true);
		expect(isRetryable("auth")).toBe(false);
		expect(isRetryable(null)).toBe(false);
		expect(isRetryable("timeout", ["http_5xx"])).toBe(false);
	});

	it("瞬时故障状态码白名单", () => {
		expect(isRetryableStatus(429)).toBe(true);
		expect(isRetryableStatus(503)).toBe(true);
		expect(isRetryableStatus(400)).toBe(false);
	});
});

describe("parseRetryAfter", () => {
	it("解析秒数与 HTTP-date", () => {
		expect(parseRetryAfter("30")).toBe(30);
		expect(parseRetryAfter(" 0 ")).toBe(0);
		const now = Date.parse("2026-01-01T00:00:00Z");
		expect(parseRetryAfter("Thu, 01 Jan 2026 00:00:30 GMT", now)).toBe(30);
	});

	it("无法解析返回 null（交由自家退避接管）", () => {
		expect(parseRetryAfter(null)).toBeNull();
		expect(parseRetryAfter("")).toBeNull();
		expect(parseRetryAfter("not-a-date")).toBeNull();
	});
});

describe("computeBackoffSeconds", () => {
	it("优先采用上游 Retry-After 并受上限钳制", () => {
		expect(computeBackoffSeconds({ attemptNo: 1, retryAfterSeconds: 30 })).toBe(
			30,
		);
		expect(
			computeBackoffSeconds({
				attemptNo: 1,
				retryAfterSeconds: 99_999,
				maxSeconds: 600,
			}),
		).toBe(600);
	});

	it("指数退避叠加 full jitter，且有下限保护", () => {
		// random=0 → 抖到最小，但不得低于 base/4
		expect(
			computeBackoffSeconds({ attemptNo: 3, baseSeconds: 60, random: () => 0 }),
		).toBe(15);
		// random=1 → 取当次上限（base × 2^(n-1)）
		expect(
			computeBackoffSeconds({ attemptNo: 3, baseSeconds: 60, random: () => 1 }),
		).toBe(240);
		// 超过上限时按 maxSeconds 收敛
		expect(
			computeBackoffSeconds({
				attemptNo: 10,
				baseSeconds: 60,
				maxSeconds: 1800,
				random: () => 1,
			}),
		).toBe(1800);
	});

	it("抖动区间落在 [base/4, ceiling] 内", () => {
		for (let attempt = 1; attempt <= 5; attempt++) {
			const value = computeBackoffSeconds({
				attemptNo: attempt,
				baseSeconds: 60,
				random: () => 0.37,
			});
			const ceiling = Math.min(1800, 60 * 2 ** (attempt - 1));
			expect(value).toBeGreaterThanOrEqual(15);
			expect(value).toBeLessThanOrEqual(ceiling);
		}
	});
});
