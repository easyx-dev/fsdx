/**
 * 外部调用错误归因与退避计算（纯函数，无 IO）
 *
 * 归因决定「是否值得重试」：只为瞬时故障（超时 / 网络 / 5xx / 限流）重试，
 * 鉴权与参数类错误重试只会重复失败并放大上游压力。
 */
import {
	EXTERNAL_RETRY_BASE_SECONDS,
	EXTERNAL_RETRY_MAX_SECONDS,
	RETRYABLE_ERROR_KINDS,
} from "#/constants/external-call";
import type { ExternalErrorKind } from "#/types/external-call";

/** 上游限流 / 临时不可用（可重试）状态码 */
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

/** 调用方主动中止的 error.name */
const ABORT_ERROR_NAME = "AbortError";

/** 网络层错误码 → 归因 */
const NETWORK_CODES = new Set([
	"ECONNREFUSED",
	"ENOTFOUND",
	"ECONNRESET",
	"EPIPE",
	"EHOSTUNREACH",
	"ENETUNREACH",
	"EAI_AGAIN",
]);

/** 超时类错误码 */
const TIMEOUT_CODES = new Set([
	"ETIMEDOUT",
	"ESOCKETTIMEDOUT",
	"UND_ERR_CONNECT_TIMEOUT",
]);

/** 读取 Node 错误对象上的 code 字段 */
function errorCode(err: unknown): string | undefined {
	if (typeof err === "object" && err !== null) {
		const code = (err as { code?: unknown }).code;
		if (typeof code === "string") return code;
	}
	return undefined;
}

/** 是否为调用方主动取消（流观测与归类共用，避免口径漂移） */
export function isAbortError(err: unknown): boolean {
	if (err instanceof Error && err.name === ABORT_ERROR_NAME) return true;
	const code = errorCode(err);
	return code === "ABORT_ERR";
}

/** HTTP 状态码归类 */
export function classifyStatus(status: number): ExternalErrorKind {
	if (status >= 200 && status < 400) return "unknown";
	if (status === 408) return "timeout";
	if (status === 429) return "rate_limit";
	if (status === 401 || status === 403) return "auth";
	if (status >= 500) return "http_5xx";
	if (status >= 400) return "http_4xx";
	return "unknown";
}

/** 读取错误对象上挂的 HTTP 状态码（多数 SDK 会把响应状态挂到 error.status 上） */
function errorStatus(err: unknown): number | undefined {
	if (typeof err === "object" && err !== null) {
		for (const key of ["status", "httpStatus"] as const) {
			const value = (err as Record<string, unknown>)[key];
			if (typeof value === "number") return value;
		}
	}
	return undefined;
}

/**
 * 异常归类：先看主动取消，再看错误对象上挂的状态码，然后看错误码与文案，
 * 最后退化为 unknown（unknown 不可重试，宁可少重试也不要把失败循环放大）
 */
export function classifyError(err: unknown): ExternalErrorKind {
	if (isAbortError(err)) return "aborted";
	const status = errorStatus(err);
	if (status !== undefined && status >= 400) return classifyStatus(status);
	const code = errorCode(err);
	if (code && TIMEOUT_CODES.has(code)) return "timeout";
	if (code && NETWORK_CODES.has(code)) return "network";
	const message = err instanceof Error ? err.message : String(err);
	if (/timeout|timed out|ETIMEDOUT/i.test(message)) return "timeout";
	if (/network|socket hang up|fetch failed/i.test(message)) return "network";
	if (err instanceof SyntaxError) return "parse";
	return "unknown";
}

/** 该归因在给定可重试集合内是否值得重试 */
export function isRetryable(
	kind: ExternalErrorKind | null | undefined,
	retryableKinds: ExternalErrorKind[] = RETRYABLE_ERROR_KINDS,
): boolean {
	if (!kind) return false;
	return retryableKinds.includes(kind);
}

/** 状态码是否属于可重试的瞬时故障（供调用方在没拿到 errorKind 时快速判断） */
export function isRetryableStatus(status: number): boolean {
	return RETRYABLE_STATUS.has(status);
}

/**
 * 解析 `Retry-After`（秒数或 HTTP-date），返回等待秒数
 * 无法解析时返回 null，交由自家退避接管
 */
export function parseRetryAfter(
	value: string | null | undefined,
	now = Date.now(),
): number | null {
	if (!value) return null;
	const trimmed = value.trim();
	if (/^\d+$/.test(trimmed)) {
		const seconds = Number(trimmed);
		return Number.isFinite(seconds) ? Math.max(0, seconds) : null;
	}
	const date = Date.parse(trimmed);
	if (Number.isNaN(date)) return null;
	return Math.max(0, Math.round((date - now) / 1000));
}

/** 退避计算入参 */
export interface BackoffInput {
	/** 即将执行的第几次尝试（从 1 起） */
	attemptNo: number;
	baseSeconds?: number;
	maxSeconds?: number;
	/** 上游 Retry-After 指定的等待秒数，存在时优先 */
	retryAfterSeconds?: number | null;
	/** 随机源（测试注入确定性实现） */
	random?: () => number;
}

/**
 * 计算下次重试的等待秒数
 *
 * 指数退避叠加 full jitter：上游恢复的瞬间，所有等待中的调用若同时醒来会自造重试风暴。
 * `delay = max(base/4, random(0, min(max, base × 2^(n-1))))`——下限保护避免近乎零延迟的抖动。
 */
export function computeBackoffSeconds(input: BackoffInput): number {
	const base = input.baseSeconds ?? EXTERNAL_RETRY_BASE_SECONDS;
	const max = input.maxSeconds ?? EXTERNAL_RETRY_MAX_SECONDS;
	const random = input.random ?? Math.random;
	if (
		input.retryAfterSeconds !== null &&
		input.retryAfterSeconds !== undefined
	) {
		return Math.min(Math.max(0, input.retryAfterSeconds), max);
	}
	const ceiling = Math.min(max, base * 2 ** Math.max(0, input.attemptNo - 1));
	const jittered = random() * ceiling;
	return Math.max(Math.round(base / 4), Math.round(jittered));
}
