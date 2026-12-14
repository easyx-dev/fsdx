/**
 * 单次外部调用的执行与记录：身份/span/步骤号构建 → 执行 → 成功或失败归因 → 落库
 *
 * 包裹式调用与事后记录都收敛到同一段「执行 → 归因 → 落库 → 指标 → 日志」逻辑，
 * 差别只在谁提供结果：包裹式由回调的抛错与否决定，事后记录由调用方直接给出。
 *
 * 这里的记录只做归因不做重放——首次失败按策略排入重试队列或直接转终态，
 * 实际重放出重试引擎负责，避免采集层与重试层各自维护退避逻辑。
 */
import { getExternalTargetPolicy } from "#/shared-services/external-observability/external-call.cache";
import {
	classifyError,
	classifyStatus,
	isAbortError,
} from "#/shared-services/external-observability/external-call.classify";
import {
	type ExternalCallContext,
	formatTraceparent,
	getExternalCallContext,
	newSpanId,
	runWithExternalCallContext,
} from "#/shared-services/external-observability/external-call.context";
import {
	type CallCompletionInput,
	type ExternalCallOptions,
	resolveFailureOutcome,
	writeCallCompletion,
} from "#/shared-services/external-observability/external-call.rows";
import { logger } from "#/shared-services/logger";
import type {
	ExternalErrorKind,
	ExternalTargetPolicy,
} from "#/types/external-call";

/** 调用回调拿到的上下文 */
export interface CallContext {
	/** 本次调用 id（可回传业务日志，便于对照） */
	callId: string;
	/** 幂等键（声明了则随请求透传给支持幂等的上游） */
	idempotencyKey?: string;
	/** 该系统的策略（超时 / 采集级别等） */
	policy: ExternalTargetPolicy;
	/** 向外注入 traceparent 时使用 */
	traceparent?: string;
}

/** 执行体返回的附加结果（HTTP 场景才有状态码与响应体） */
export interface ExecutorResult<T> {
	result: T;
	httpStatus?: number;
	responseBody?: unknown;
	responseSize?: number;
}

/** 执行体结果的业务解读：HTTP 场景非 2xx 也是「已拿到响应但调用失败」 */
export interface CallInterpretation {
	ok: boolean;
	errorKind?: ExternalErrorKind;
	error?: string;
	retryAfterSeconds?: number | null;
}

/**
 * 执行并记录一次调用（所有入口的公共骨架）
 *
 * 只做记录与归因，不重试——首次失败按策略排入重试队列或直接转终态，
 * 实际重放出重试引擎负责，避免采集层与重试层各自维护退避逻辑。
 *
 * `interpret` 用于「拿到了响应但业务上算失败」的情形（如 4xx/5xx）：
 * 这类不再是抛错，需要调用方显式声明判据。
 */
export async function executeAndRecord<T>(
	options: ExternalCallOptions,
	executor: (ctx: CallContext) => Promise<ExecutorResult<T>>,
	interpret?: (outcome: ExecutorResult<T>) => CallInterpretation,
): Promise<T> {
	const policy = await getExternalTargetPolicy(options.system);
	// 惰性建链：入站开放 API 只在真正发生出站调用时才落链行（无该钩子时不额外挂起）
	const ensureTrace = getExternalCallContext()?.ensureTrace;
	if (ensureTrace) await ensureTrace();
	const outer = getExternalCallContext();
	const { callContext, base } = buildCallFrame(options, policy, outer);

	try {
		const outcome = await runWithExternalCallContext(
			{
				traceId: outer?.traceId,
				traceKey: outer?.traceKey,
				parentSpanId: base.spanId,
			},
			() => executor(callContext),
		);
		const durationMs = Date.now() - base.startedAt.getTime();
		const verdict = interpret?.(outcome) ?? { ok: true };
		if (!verdict.ok) {
			completeInterpretedFailure(
				base,
				outcome,
				verdict,
				options,
				policy,
				durationMs,
			);
			outer?.reportCall?.("failed");
			return outcome.result;
		}
		completeCallSuccess(base, outcome, durationMs);
		outer?.reportCall?.("success");
		return outcome.result;
	} catch (err) {
		recordFailure(base, err);
		// 主动取消不属上游故障：汇报为 canceled，链汇总不计失败
		outer?.reportCall?.(isAbortError(err) ? "canceled" : "failed");
		throw err;
	}
}

/** 一次调用的身份与记录骨架：callId / span 与步骤号在此一次性确定 */
function buildCallFrame(
	options: ExternalCallOptions,
	policy: ExternalTargetPolicy,
	outer: ExternalCallContext | undefined,
): {
	callContext: CallContext;
	base: Omit<CallCompletionInput, "status" | "durationMs">;
} {
	const step = outer?.nextStep?.();
	const callId = crypto.randomUUID();
	const spanId = newSpanId();
	return {
		callContext: {
			callId,
			idempotencyKey: options.replay?.idempotencyKey,
			policy,
			traceparent: formatTraceparent(outer?.traceKey, spanId),
		},
		base: {
			callId,
			traceId: outer?.traceId,
			stepIndex: step?.stepIndex,
			spanId,
			parentSpanId: step?.parentSpanId ?? outer?.parentSpanId,
			options,
			policy,
			startedAt: new Date(),
			attemptCount: 1,
		},
	};
}

/** 成功分支：落 success 记录 */
function completeCallSuccess<T>(
	base: Omit<CallCompletionInput, "status" | "durationMs">,
	outcome: ExecutorResult<T>,
	durationMs: number,
): void {
	writeCallCompletion({
		...base,
		status: "success",
		durationMs,
		httpStatus: outcome.httpStatus,
		responseBody: outcome.responseBody,
		responseSize: outcome.responseSize,
	});
}

/** 拿到响应但业务判据判为失败：归因后按策略定终态（重试队列 / 终态）落记录 */
function completeInterpretedFailure<T>(
	base: Omit<CallCompletionInput, "status" | "durationMs">,
	outcome: ExecutorResult<T>,
	verdict: CallInterpretation,
	options: ExternalCallOptions,
	policy: ExternalTargetPolicy,
	durationMs: number,
): void {
	const errorKind = verdict.errorKind ?? "unknown";
	const retryOutcome = resolveFailureOutcome({
		errorKind,
		attemptCount: 1,
		maxAttempts: options.maxAttempts ?? policy.maxAttempts,
		policy,
		replayMode: options.replay?.mode ?? "none",
		retryAfterSeconds: verdict.retryAfterSeconds,
	});
	writeCallCompletion({
		...base,
		status: retryOutcome.status,
		durationMs,
		httpStatus: outcome.httpStatus,
		errorKind,
		error: verdict.error,
		retryAfterSeconds: verdict.retryAfterSeconds,
		nextRetryAt: retryOutcome.nextRetryAt,
		responseBody: outcome.responseBody,
		responseSize: outcome.responseSize,
	});
}

/** 失败收口：归因 → 终态判定 → 落库（错误原样抛回业务） */
export function recordFailure(
	base: Omit<CallCompletionInput, "status" | "durationMs">,
	err: unknown,
): void {
	const durationMs = Date.now() - base.startedAt.getTime();
	if (isAbortError(err)) {
		// 主动取消不属上游故障：记为 canceled，不计失败率
		writeCallCompletion({ ...base, status: "canceled", durationMs });
		return;
	}
	const errorKind = classifyError(err);
	const error = err instanceof Error ? err.message : String(err);
	const retryAfterSeconds = readRetryAfterSeconds(err);
	const outcome = resolveFailureOutcome({
		errorKind,
		attemptCount: base.attemptCount,
		maxAttempts: base.options.maxAttempts ?? base.policy.maxAttempts,
		policy: base.policy,
		replayMode: base.options.replay?.mode ?? "none",
		retryAfterSeconds,
	});
	writeCallCompletion({
		...base,
		status: outcome.status,
		durationMs,
		errorKind,
		error,
		retryAfterSeconds,
		nextRetryAt: outcome.nextRetryAt,
	});
}

/** 从异常上读上游给出的 Retry-After 秒数（HTTP 客户端会把响应头挂到 error 上） */
function readRetryAfterSeconds(err: unknown): number | null {
	if (typeof err === "object" && err !== null) {
		const value = (err as { retryAfterSeconds?: unknown }).retryAfterSeconds;
		if (typeof value === "number") return value;
	}
	return null;
}

/** 事后记录入参：调用方已经拿到结果，只需上报 */
export interface RecordExternalCallInput extends ExternalCallOptions {
	success: boolean;
	/** 耗时（毫秒） */
	duration: number;
	/** 响应状态码 */
	status?: number;
	/** 失败原因（字符串或异常） */
	error?: unknown;
	/** 响应体（按 capture 截断脱敏） */
	responseBody?: unknown;
	/** 响应体体积（字节） */
	responseSize?: number;
	/** 若已知上游可重试等待，可显式给出 */
	retryAfterSeconds?: number | null;
}

/**
 * 事后记录一次调用（fire-and-forget：不阻塞调用方，不抛错）
 *
 * 必须显式 catch：调用方（push 投递、AI 调用）不会 await 它，
 * 一旦漏出未处理拒绝，bootstrap 的 unhandledRejection 兜底会直接关停进程。
 */
export function recordExternalCall(input: RecordExternalCallInput): void {
	void recordExternalCallAsync(input).catch((err) => {
		logger.warn({ err, system: input.system }, "外部调用记录失败（已忽略）");
	});
}

/** 事后记录的异步实现：需要读策略缓存，故单独导出便于测试等待 */
export async function recordExternalCallAsync(
	input: RecordExternalCallInput,
): Promise<void> {
	const policy = await getExternalTargetPolicy(input.system);
	const ensureTrace = getExternalCallContext()?.ensureTrace;
	if (ensureTrace) await ensureTrace();
	const outer = getExternalCallContext();
	const step = outer?.nextStep?.();
	const startedAt = new Date(Date.now() - Math.max(0, input.duration));
	const base: Omit<CallCompletionInput, "status" | "durationMs"> = {
		callId: crypto.randomUUID(),
		traceId: outer?.traceId,
		stepIndex: step?.stepIndex,
		spanId: newSpanId(),
		parentSpanId: step?.parentSpanId ?? outer?.parentSpanId,
		options: input,
		policy,
		startedAt,
		attemptCount: 1,
		httpStatus: input.status,
		responseBody: input.responseBody,
		responseSize: input.responseSize,
		error: typeof input.error === "string" ? input.error : undefined,
	};
	if (input.success) {
		writeCallCompletion({
			...base,
			status: "success",
			durationMs: input.duration,
		});
		outer?.reportCall?.("success");
		return;
	}
	const errorKind = resolveErrorKind(input);
	const outcome = resolveFailureOutcome({
		errorKind,
		attemptCount: 1,
		maxAttempts: input.maxAttempts ?? policy.maxAttempts,
		policy,
		replayMode: input.replay?.mode ?? "none",
		retryAfterSeconds: input.retryAfterSeconds,
	});
	writeCallCompletion({
		...base,
		status: outcome.status,
		durationMs: input.duration,
		errorKind,
		error:
			typeof input.error === "string" ? input.error : errorMessage(input.error),
		retryAfterSeconds: input.retryAfterSeconds,
		nextRetryAt: outcome.nextRetryAt,
	});
	outer?.reportCall?.("failed");
}

/** 事后记录的错误归因：状态码优先（适配器拿到的就是 HTTP 结果），其次按错误对象 */
function resolveErrorKind(
	input: RecordExternalCallInput,
): ReturnType<typeof classifyError> {
	if (input.status && input.status >= 400) return classifyStatus(input.status);
	if (input.error) return classifyError(input.error);
	return "unknown";
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
