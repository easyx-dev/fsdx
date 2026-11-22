/**
 * 外部调用采集入口：链路作用域 / 包裹式调用 / 事后记录 / 流式观测
 *
 * 三条入口最终收敛到同一段「执行 → 归因 → 落库 → 指标 → 日志」逻辑，
 * 差别只在谁提供结果：包裹式由回调的抛错与否决定，事后记录由调用方直接给出。
 *
 * 观测自身故障绝不向业务抛：trace 初始行写失败时降级为无链记录，call 行走缓冲。
 */
import { eq } from "drizzle-orm";
import { db } from "#/db/index";
import { externalTrace } from "#/db/schema";
import {
	enqueueExternalCallWrite,
	flushExternalCalls,
} from "#/shared-services/external-observability/external-call.batch";
import { getExternalTargetPolicy } from "#/shared-services/external-observability/external-call.cache";
import {
	classifyError,
	classifyStatus,
	isAbortError,
} from "#/shared-services/external-observability/external-call.classify";
import {
	formatTraceparent,
	getExternalCallContext,
	newSpanId,
	newTraceKey,
	runWithExternalCallContext,
} from "#/shared-services/external-observability/external-call.context";
import {
	capPayload,
	redactValue,
} from "#/shared-services/external-observability/external-call.redact";
import {
	type CallCompletionInput,
	type ExternalCallOptions,
	emitAttemptMetrics,
	emitCallMetrics,
	resolveFailureOutcome,
	writeCallCompletion,
} from "#/shared-services/external-observability/external-call.rows";
import { logger } from "#/shared-services/logger";
import { externalTracesTotal } from "#/shared-services/metrics";
import type {
	ExternalCallStatus,
	ExternalErrorKind,
	ExternalJson,
	ExternalTargetPolicy,
	ExternalTraceStatus,
} from "#/types/external-call";

/** 链路作用域入参 */
export interface StartTraceInput {
	/** 来源模块 code（push / ai / demo …） */
	source: string;
	/** 动作名，如 push.send */
	name?: string;
	/** 业务引用（批次 id、实体 id），供管理端深链回业务 */
	sourceRef?: string;
	/** 业务上下文快照（脱敏后 ≤4KB） */
	context?: Record<string, unknown>;
}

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

/** 链路作用域：一次业务动作 = 一条链 */
export interface ExternalTraceScope {
	/** 链 id（trace 落库失败时为 undefined，此时仍记录每一步但不挂链） */
	readonly traceId?: string;
	readonly traceKey: string;
	/** 链内一步：抛错即失败，成功即 success */
	call<T>(
		options: ExternalCallOptions,
		fn: (ctx: CallContext) => Promise<T>,
	): Promise<T>;
	/** 记录一个未执行的步骤（上游失败后的跳过，让链路代价透明） */
	skip(options: ExternalCallOptions, reason: string): Promise<void>;
	/**
	 * 在链路上下文中执行任意逻辑
	 * 内部发生的采集（`externalFetch` / `runExternalCall` / `recordExternalCall`）
	 * 会自动挂到当前链上并各自编号为独立步骤——聚合型业务（如一次推送投递多渠道路径）
	 * 不需要为每一步显式包裹
	 */
	run<T>(fn: () => Promise<T>): Promise<T>;
	/** 汇总并结束链路（可重复调用，只生效一次） */
	finish(): Promise<void>;
}

/** 链内计数与状态（闭包持有，避免全局态） */
interface TraceState {
	total: number;
	success: number;
	failed: number;
	stepIndex: number;
	finished: boolean;
	startedAt: number;
}

/** 创建一条调用链：初始行同步落库（外键与崩溃安全），汇总在 finish 时回写 */
export async function startTrace(
	input: StartTraceInput,
): Promise<ExternalTraceScope> {
	const traceKey = newTraceKey();
	const state: TraceState = {
		total: 0,
		success: 0,
		failed: 0,
		stepIndex: 0,
		finished: false,
		startedAt: Date.now(),
	};
	const initialTraceId = crypto.randomUUID();
	let traceId: string | undefined = initialTraceId;

	try {
		await db.insert(externalTrace).values({
			id: initialTraceId,
			traceKey,
			source: input.source,
			sourceRef: input.sourceRef ?? null,
			name: input.name ?? null,
			status: "running",
			context: input.context
				? (capPayload(redactValue(input.context)).value as ExternalJson)
				: null,
		});
	} catch (err) {
		// 降级为无链记录：过程不丢，只是不具备链路归属
		traceId = undefined;
		logger.warn(
			{ err, source: input.source },
			"调用链初始行写入失败，降级为无链记录",
		);
	}

	const contextBase = {
		traceId,
		traceKey,
		source: input.source,
		nextStep: () => {
			const stepIndex = state.stepIndex++;
			return { stepIndex };
		},
		reportCall: (status: ExternalCallStatus) => {
			state.total += 1;
			if (status === "success") state.success += 1;
			else if (status === "skipped" || status === "canceled") return;
			else state.failed += 1;
		},
	};

	const finish = async (): Promise<void> => {
		if (state.finished) return;
		state.finished = true;
		const status: ExternalTraceStatus =
			state.failed === 0 ? "success" : state.success > 0 ? "partial" : "failed";
		const durationMs = Date.now() - state.startedAt;
		// 先落汇总再埋指标：指标出错（如注册表缺字段）不能连累链状态写不进去——
		// 否则链路会永久停在 running，异常还会从业务侧的 finally 冒出去
		try {
			if (traceId && state.total === 0) {
				// 一步都没发出去的链（如告警场景没有任何匹配渠道）在观测表里没有信息量，
				// 直接删掉：否则每触发一次空投递就多一行「0 步」噪声
				await db.delete(externalTrace).where(eq(externalTrace.id, traceId));
				logger.debug(
					{ traceId, source: input.source, name: input.name },
					"链路无任何调用，不保留记录",
				);
				return;
			}
			if (traceId) {
				enqueueExternalCallWrite({
					type: "trace",
					id: traceId,
					patch: {
						status,
						callTotal: state.total,
						callSuccess: state.success,
						callFailed: state.failed,
						durationMs,
					},
				});
				await flushExternalCalls();
			}
			externalTracesTotal.inc({ source: input.source, status });
			logger.info(
				{
					traceId,
					source: input.source,
					name: input.name,
					sourceRef: input.sourceRef,
					status,
					callTotal: state.total,
					callFailed: state.failed,
					durationMs,
				},
				"外部调用链路完成",
			);
		} catch (err) {
			// 收尾失败只记日志：观测自身的故障绝不改变业务结果
			logger.warn(
				{ err, traceId, source: input.source },
				"外部调用链路收尾失败",
			);
		}
	};

	const scope: ExternalTraceScope = {
		traceId,
		traceKey,
		async call<T>(
			options: ExternalCallOptions,
			fn: (ctx: CallContext) => Promise<T>,
		) {
			return runWithExternalCallContext(contextBase, () =>
				executeAndRecord(options, async (ctx) => ({ result: await fn(ctx) })),
			);
		},
		skip: async (options: ExternalCallOptions, reason: string) => {
			await runWithExternalCallContext(contextBase, async () => {
				const policy = await getExternalTargetPolicy(options.system);
				const ctx = getExternalCallContext();
				const step = ctx?.nextStep?.();
				const now = new Date();
				writeCallCompletion({
					callId: crypto.randomUUID(),
					traceId,
					stepIndex: step?.stepIndex,
					spanId: newSpanId(),
					parentSpanId: step?.parentSpanId,
					options,
					policy,
					startedAt: now,
					status: "skipped",
					attemptCount: 0,
					durationMs: 0,
					error: reason,
				});
				ctx?.reportCall?.("skipped");
			});
		},
		async run<T>(fn: () => Promise<T>) {
			return runWithExternalCallContext(contextBase, fn);
		},
		finish,
	};
	return scope;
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
	const outer = getExternalCallContext();
	const traceId = outer?.traceId;
	const step = outer?.nextStep?.();
	const callId = crypto.randomUUID();
	const spanId = newSpanId();
	const parentSpanId = step?.parentSpanId ?? outer?.parentSpanId;
	const traceparent = formatTraceparent(outer?.traceKey, spanId);
	const startedAt = new Date();
	const callContext: CallContext = {
		callId,
		idempotencyKey: options.replay?.idempotencyKey,
		policy,
		traceparent,
	};
	const base: Omit<CallCompletionInput, "status" | "durationMs"> = {
		callId,
		traceId,
		stepIndex: step?.stepIndex,
		spanId,
		parentSpanId,
		options,
		policy,
		startedAt,
		attemptCount: 1,
	};

	try {
		const outcome = await runWithExternalCallContext(
			{ traceId, traceKey: outer?.traceKey, parentSpanId: spanId },
			() => executor(callContext),
		);
		const durationMs = Date.now() - startedAt.getTime();
		const verdict = interpret?.(outcome) ?? { ok: true };
		if (!verdict.ok) {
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
			outer?.reportCall?.("failed");
			return outcome.result;
		}
		writeCallCompletion({
			...base,
			status: "success",
			durationMs,
			httpStatus: outcome.httpStatus,
			responseBody: outcome.responseBody,
			responseSize: outcome.responseSize,
		});
		outer?.reportCall?.("success");
		return outcome.result;
	} catch (err) {
		recordFailure(base, err);
		// 主动取消不属上游故障：汇报为 canceled，链汇总不计失败
		outer?.reportCall?.(isAbortError(err) ? "canceled" : "failed");
		throw err;
	}
}

/** 失败收口：归因 → 终态判定 → 落库（错误原样抛回业务） */
function recordFailure(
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

/**
 * 包裹式调用：无链路上下文时自动开一条单调用链并结束它
 * 业务只想「记一笔」而上游没有多步概念时用它，避免为单步显式建链
 */
export async function runExternalCall<T>(
	options: ExternalCallOptions,
	fn: (ctx: CallContext) => Promise<T>,
): Promise<T> {
	if (getExternalCallContext()?.traceId !== undefined) {
		return executeAndRecord(options, async (ctx) => ({
			result: await fn(ctx),
		}));
	}
	const trace = await startTrace({
		source: options.system,
		name: options.operation,
	});
	try {
		const result = await trace.call(options, fn);
		await trace.finish();
		return result;
	} catch (err) {
		await trace.finish();
		throw err;
	}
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

/** 事后记录的错误归因：有状态码按状态码，否则按错误对象 */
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

/**
 * 观测流式外部调用
 *
 * 单次记录只能覆盖「请求已发出」这一时点，对流式响应既测不到真实耗时、也漏掉流内失败，
 * 故按流生命周期收口：自然结束记成功（整段耗时）、流内抛错记失败并原样抛出、
 * 消费方中途放弃（客户端断开）不记结果，避免把取消计入失败率。
 */
export async function* observeExternalStream<T>(
	stream: AsyncIterable<T>,
	options: ExternalCallOptions,
): AsyncGenerator<T> {
	const policy = await getExternalTargetPolicy(options.system);
	const outer = getExternalCallContext();
	const step = outer?.nextStep?.();
	const callId = crypto.randomUUID();
	const startedAt = new Date();
	let settled = false;
	const base: Omit<CallCompletionInput, "status" | "durationMs"> = {
		callId,
		traceId: outer?.traceId,
		stepIndex: step?.stepIndex,
		spanId: newSpanId(),
		parentSpanId: step?.parentSpanId ?? outer?.parentSpanId,
		options,
		policy,
		startedAt,
		attemptCount: 1,
	};
	try {
		for await (const chunk of stream) {
			yield chunk;
		}
		settled = true;
		writeCallCompletion({
			...base,
			status: "success",
			durationMs: Date.now() - startedAt.getTime(),
		});
		outer?.reportCall?.("success");
	} catch (err) {
		settled = true;
		recordFailure(base, err);
		outer?.reportCall?.(isAbortError(err) ? "canceled" : "failed");
		throw err;
	} finally {
		// 未 settle 即退出 = 消费方提前 break，不计结果（取消不算失败）
		if (!settled) {
			logger.debug(
				{ callId, system: options.system, operation: options.operation },
				"外部流式调用被消费方放弃，不记录结果",
			);
		}
	}
}

/** 供适配器复用：把已有结果转成事后记录（push 等「适配器只返回结果」的模块用） */
export function toRecordInput(
	options: ExternalCallOptions,
	result: {
		ok: boolean;
		durationMs: number;
		httpStatus?: number;
		error?: string;
		errorKind?: string;
		responseBody?: unknown;
	},
): RecordExternalCallInput {
	return {
		...options,
		success: result.ok,
		duration: result.durationMs,
		status: result.httpStatus,
		error: result.ok ? undefined : (result.error ?? "调用失败"),
		responseBody: result.responseBody,
	};
}

export type { ExternalCallOptions, ExternalCallStatus };
/** 供重试引擎与测试使用：把结果直接写成记录（不经执行体） */
export { emitAttemptMetrics, emitCallMetrics, writeCallCompletion };
