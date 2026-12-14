/**
 * 外部调用的链路生命周期：建链（初始行同步落库）、链内计数与步骤号、跳过步骤、收尾汇总
 *
 * 一次业务动作 = 一条链：链初始行同步写入（外键与崩溃安全），汇总在 finish 时回写；
 * 一步都没发出的空链直接丢弃，避免每次空投递在观测表里留一行「0 步」噪声。
 *
 * 观测自身故障绝不向业务抛：链行写失败降级为无链记录（过程不丢、只是不再挂链），
 * 收尾失败只记日志。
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
	type ExternalCallContext,
	getExternalCallContext,
	newSpanId,
	newTraceKey,
	runWithExternalCallContext,
	updateExternalCallContext,
} from "#/shared-services/external-observability/external-call.context";
import {
	capPayload,
	redactValue,
} from "#/shared-services/external-observability/external-call.redact";
import {
	type ExternalCallOptions,
	writeCallCompletion,
} from "#/shared-services/external-observability/external-call.rows";
import { logger } from "#/shared-services/logger";
import { externalTracesTotal } from "#/shared-services/metrics";
import type {
	ExternalCallStatus,
	ExternalJson,
	ExternalTraceStatus,
} from "#/types/external-call";
import {
	type CallContext,
	executeAndRecord,
} from "./external-call.call-recorder";

/** 链路作用域入参 */
export interface StartTraceInput {
	/** 来源模块 code（push / ai / open-api / demo …） */
	source: string;
	/** 动作名，如 push.send */
	name?: string;
	/** 业务引用（批次 id、实体 id），供管理端深链回业务 */
	sourceRef?: string;
	/** 业务上下文快照（脱敏后 ≤4KB） */
	context?: Record<string, unknown>;
	/** 复用上游链路身份（入站开放 API 透传 traceparent 时传入） */
	traceKey?: string;
	/** 上游 span-id：作为本链路第一步的父节点 */
	parentSpanId?: string;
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
	/**
	 * 把本链上下文并入当前上下文（不执行回调）
	 * 供惰性建链使用：链路行建立后，调用方后续的出站调用即挂到本链
	 */
	attach(): void;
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
	const traceKey = input.traceKey ?? newTraceKey();
	const state = createTraceState();
	const traceId = await insertInitialTraceRow(input, traceKey);
	const contextBase = buildTraceContextBase(input, traceKey, traceId, state);
	const finish = createTraceFinisher(input, traceId, state);

	return {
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
		async skip(options: ExternalCallOptions, reason: string) {
			await runWithExternalCallContext(contextBase, () =>
				recordSkippedCall(options, reason, traceId),
			);
		},
		async run<T>(fn: () => Promise<T>) {
			return runWithExternalCallContext(contextBase, fn);
		},
		attach() {
			updateExternalCallContext(contextBase);
		},
		finish,
	};
}

/** 链内计数初值 */
function createTraceState(): TraceState {
	return {
		total: 0,
		success: 0,
		failed: 0,
		stepIndex: 0,
		finished: false,
		startedAt: Date.now(),
	};
}

/** 同步写入链初始行；写失败降级为无链记录（过程不丢，只是不具备链路归属） */
async function insertInitialTraceRow(
	input: StartTraceInput,
	traceKey: string,
): Promise<string | undefined> {
	const traceId = crypto.randomUUID();
	try {
		await db.insert(externalTrace).values({
			id: traceId,
			traceKey,
			source: input.source,
			sourceRef: input.sourceRef ?? null,
			name: input.name ?? null,
			status: "running",
			context: input.context
				? (capPayload(redactValue(input.context)).value as ExternalJson)
				: null,
		});
		return traceId;
	} catch (err) {
		logger.warn(
			{ err, source: input.source },
			"调用链初始行写入失败，降级为无链记录",
		);
		return undefined;
	}
}

/** 链上下文基础：步骤号自增与状态汇报都收敛在此，调用方不必手工编号 */
function buildTraceContextBase(
	input: StartTraceInput,
	traceKey: string,
	traceId: string | undefined,
	state: TraceState,
): Partial<ExternalCallContext> {
	return {
		traceId,
		traceKey,
		parentSpanId: input.parentSpanId,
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
}

/** 链终态：无失败即 success，成败皆有即 partial，全失败即 failed */
function resolveTraceStatus(state: TraceState): ExternalTraceStatus {
	if (state.failed === 0) return "success";
	return state.success > 0 ? "partial" : "failed";
}

/** 汇总收尾：落链状态 + 指标 + 日志；收尾失败只记日志，观测自身的故障绝不改变业务结果 */
function createTraceFinisher(
	input: StartTraceInput,
	traceId: string | undefined,
	state: TraceState,
): () => Promise<void> {
	return async () => {
		if (state.finished) return;
		state.finished = true;
		const status = resolveTraceStatus(state);
		const durationMs = Date.now() - state.startedAt;
		// 先落汇总再埋指标：指标出错（如注册表缺字段）不能连累链状态写不进去——
		// 否则链路会永久停在 running，异常还会从业务侧的 finally 冒出去
		try {
			if (traceId && state.total === 0) {
				await dropEmptyTrace(traceId, input);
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
			logger.debug(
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
			logger.warn(
				{ err, traceId, source: input.source },
				"外部调用链路收尾失败",
			);
		}
	};
}

/**
 * 丢掉一步都没发出去的链（如告警场景没有任何匹配渠道）
 * 这类链在观测表里没有信息量，留着只会让每次空投递多一行「0 步」噪声
 */
async function dropEmptyTrace(
	traceId: string,
	input: StartTraceInput,
): Promise<void> {
	await db.delete(externalTrace).where(eq(externalTrace.id, traceId));
	logger.debug(
		{ traceId, source: input.source, name: input.name },
		"链路无任何调用，不保留记录",
	);
}

/** 记录一个未执行的步骤（上游失败后的跳过），让链路代价透明 */
async function recordSkippedCall(
	options: ExternalCallOptions,
	reason: string,
	traceId: string | undefined,
): Promise<void> {
	const policy = await getExternalTargetPolicy(options.system);
	const ctx = getExternalCallContext();
	const step = ctx?.nextStep?.();
	writeCallCompletion({
		callId: crypto.randomUUID(),
		traceId,
		stepIndex: step?.stepIndex,
		spanId: newSpanId(),
		parentSpanId: step?.parentSpanId,
		options,
		policy,
		startedAt: new Date(),
		status: "skipped",
		attemptCount: 0,
		durationMs: 0,
		error: reason,
	});
	ctx?.reportCall?.("skipped");
}

/**
 * 包裹式调用：无链路上下文时自动开一条单调用链并结束它
 * 业务只想「记一笔」而上游没有多步概念时用它，避免为单步显式建链
 */
export async function runExternalCall<T>(
	options: ExternalCallOptions,
	fn: (ctx: CallContext) => Promise<T>,
): Promise<T> {
	// 惰性建链：有上游 context 的 ensureTrace 时先落链，避免另开一条新链丢失上游 trace-id
	const ensureTrace = getExternalCallContext()?.ensureTrace;
	if (ensureTrace) await ensureTrace();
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
