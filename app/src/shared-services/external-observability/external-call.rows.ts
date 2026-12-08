/**
 * 调用记录行构造：把一次调用的结果装配成 external_call / external_call_attempt 行
 *
 * 采集入口（recorder）与重试引擎（replay）共用同一套装配逻辑——落库字段、
 * 采集级别下沉、失败终态判定、指标埋点只能有一处实现，否则两条路径的口径会漂移。
 */

import {
	EXTERNAL_LEASE_SECONDS,
	EXTERNAL_MAX_ATTEMPTS,
} from "#/constants/external-call";
import type { externalCall, externalCallAttempt } from "#/db/schema";
import { enqueueExternalCallWrite } from "#/shared-services/external-observability/external-call.batch";
import {
	computeBackoffSeconds,
	isRetryable,
} from "#/shared-services/external-observability/external-call.classify";
import {
	capPayload,
	capReplayPayload,
	redactHeaders,
	redactUrl,
	redactValue,
	truncateText,
} from "#/shared-services/external-observability/external-call.redact";
import { logger } from "#/shared-services/logger";
import {
	externalCallAttemptsTotal,
	externalCallDurationSeconds,
	externalCallFailuresTotal,
	externalCallsTotal,
} from "#/shared-services/metrics";
import {
	getRequestId,
	getRequestOperator,
} from "#/shared-services/request-context";
import type {
	ExternalAttemptStatus,
	ExternalAttemptTrigger,
	ExternalCallKind,
	ExternalCallStatus,
	ExternalCapture,
	ExternalErrorKind,
	ExternalJson,
	ExternalReplayMode,
	ExternalRequestSnapshot,
	ExternalTargetPolicy,
} from "#/types/external-call";

/** 采集入口的调用描述（业务侧提供） */
export interface ExternalCallOptions {
	/** 外部系统 code（对应 external_target.code） */
	system: string;
	/** 业务操作码常量，禁止拼接动态值 */
	operation: string;
	kind?: ExternalCallKind;
	method?: string;
	url?: string;
	requestHeaders?: Record<string, string>;
	requestBody?: unknown;
	/** 重试声明：none 不可重试 / handler 业务重放器 / http 快照原样重放 */
	replay?: {
		mode: ExternalReplayMode;
		key?: string;
		payload?: unknown;
		idempotencyKey?: string;
	};
	/** 覆盖档案的采集级别 */
	capture?: ExternalCapture;
	/** 覆盖档案的最大尝试数 */
	maxAttempts?: number;
	/** 附加元数据（进日志，不入库） */
	metadata?: Record<string, unknown>;
}

/** 一次调用的结果描述 */
export interface CallCompletionInput {
	callId: string;
	traceId?: string;
	parentCallId?: string;
	stepIndex?: number;
	spanId?: string;
	parentSpanId?: string;
	options: ExternalCallOptions;
	policy: ExternalTargetPolicy;
	startedAt: Date;
	status: ExternalCallStatus;
	attemptCount: number;
	nextRetryAt?: Date | null;
	durationMs: number;
	httpStatus?: number;
	errorKind?: ExternalErrorKind;
	error?: string;
	retryAfterSeconds?: number | null;
	responseBody?: unknown;
	responseSize?: number;
}

/** 采集级别：失败时至少 meta——排障必需的请求摘要不允许被配置关掉 */
export function resolveCapture(
	policy: ExternalTargetPolicy,
	options: ExternalCallOptions,
	failed: boolean,
): ExternalCapture {
	const declared = options.capture ?? policy.capture;
	if (failed && declared === "none") return "meta";
	return declared;
}

/** 构造脱敏后的请求快照（capture=none 时不落） */
function buildSnapshot(
	options: ExternalCallOptions,
	capture: ExternalCapture,
): { snapshot?: ExternalRequestSnapshot; rawSize: number } {
	if (capture === "none") return { rawSize: 0 };
	const headers = redactHeaders(options.requestHeaders);
	const body =
		capture === "full"
			? (redactValue(options.requestBody) as ExternalJson)
			: undefined;
	const raw: ExternalRequestSnapshot = {
		method: options.method,
		url: options.url ? redactUrl(options.url) : undefined,
		headers,
		body,
		capture,
	};
	const capped = capPayload(raw);
	return {
		snapshot: (capped.value ?? raw) as ExternalRequestSnapshot,
		rawSize: capped.rawSize,
	};
}

/** 构造待写入的调用记录行 */
export function buildCallRow(
	input: CallCompletionInput,
): typeof externalCall.$inferInsert {
	const { options, policy } = input;
	const capture = resolveCapture(policy, options, input.status !== "success");
	const { snapshot } = buildSnapshot(options, capture);
	const operator = getRequestOperator();
	const replay = options.replay;
	const replayPayload =
		replay?.payload === undefined
			? undefined
			: {
					payload: capReplayPayload(redactValue(replay.payload))
						.value as ExternalJson,
				};

	return {
		id: input.callId,
		traceId: input.traceId ?? null,
		parentCallId: input.parentCallId ?? null,
		stepIndex: input.stepIndex ?? null,
		spanId: input.spanId ?? null,
		parentSpanId: input.parentSpanId ?? null,
		system: options.system,
		operation: options.operation,
		kind: options.kind ?? "http",
		method: options.method ?? null,
		url: options.url ? redactUrl(options.url).slice(0, 2000) : null,
		status: input.status,
		attemptCount: input.attemptCount,
		maxAttempts:
			options.maxAttempts ?? policy.maxAttempts ?? EXTERNAL_MAX_ATTEMPTS,
		nextRetryAt: input.nextRetryAt ?? null,
		leaseExpiresAt: null,
		errorKind: input.errorKind ?? null,
		lastError: truncateText(input.error),
		retryAfterSeconds: input.retryAfterSeconds ?? null,
		httpStatus: input.httpStatus ?? null,
		durationMs: input.durationMs,
		responseSize: input.responseSize ?? 0,
		requestSnapshot: snapshot ?? null,
		responseBody:
			capture === "none"
				? null
				: truncateText(
						typeof input.responseBody === "string"
							? String(redactValue(input.responseBody))
							: JSON.stringify(redactValue(input.responseBody) ?? ""),
					),
		replayMode: replay?.mode ?? "none",
		replayKey: replay?.key ?? null,
		replayPayload: replayPayload ?? null,
		idempotencyKey: replay?.idempotencyKey ?? null,
		requestId: getRequestId() ?? null,
		operatorId: operator.id ?? null,
		operatorName: operator.username ?? null,
		operatorType: operator.type,
		startedAt: input.startedAt,
	};
}

/** 构造待写入的尝试记录行 */
export function buildAttemptRow(input: {
	callId: string;
	attemptNo: number;
	trigger: ExternalAttemptTrigger;
	status: ExternalAttemptStatus;
	startedAt: Date;
	durationMs: number;
	httpStatus?: number;
	errorKind?: ExternalErrorKind;
	error?: string;
	responseBody?: unknown;
	operator?: { id: string; name: string };
}): typeof externalCallAttempt.$inferInsert {
	return {
		callId: input.callId,
		attemptNo: input.attemptNo,
		trigger: input.trigger,
		status: input.status,
		startedAt: input.startedAt,
		durationMs: input.durationMs,
		httpStatus: input.httpStatus ?? null,
		errorKind: input.errorKind ?? null,
		error: truncateText(input.error),
		responseBody:
			input.responseBody === undefined
				? null
				: truncateText(JSON.stringify(redactValue(input.responseBody) ?? "")),
		operatorId: input.operator?.id ?? null,
		operatorName: input.operator?.name ?? null,
	};
}

/**
 * 失败后的状态判定
 * 只有瞬时故障、还有剩余尝试、且声明了重放方式时才排入重试队列；否则直接进终态
 */
export function resolveFailureOutcome(input: {
	errorKind: ExternalErrorKind;
	attemptCount: number;
	maxAttempts: number;
	policy: ExternalTargetPolicy;
	replayMode: ExternalReplayMode;
	retryAfterSeconds?: number | null;
}): { status: ExternalCallStatus; nextRetryAt: Date | null } {
	const canRetry =
		input.replayMode !== "none" &&
		input.attemptCount < input.maxAttempts &&
		isRetryable(input.errorKind, input.policy.retryableKinds);
	if (!canRetry) return { status: "dead", nextRetryAt: null };
	const delay = computeBackoffSeconds({
		attemptNo: input.attemptCount,
		baseSeconds: input.policy.baseSeconds,
		maxSeconds: input.policy.maxSeconds,
		retryAfterSeconds: input.retryAfterSeconds,
	});
	return { status: "failed", nextRetryAt: new Date(Date.now() + delay * 1000) };
}

/**
 * 埋调用级指标（成功 / 失败 / 跳过 / 取消都计数，口径完整）
 * 埋点失败只记 debug：观测自身的故障不得中断调用记录写入或定时任务
 */
export function emitCallMetrics(
	system: string,
	operation: string,
	status: ExternalCallStatus,
	durationMs: number,
	errorKind?: ExternalErrorKind,
): void {
	try {
		externalCallsTotal.inc({ system, operation, outcome: status });
		externalCallDurationSeconds.observe(durationMs / 1000, {
			system,
			operation,
		});
		if (errorKind) {
			externalCallFailuresTotal.inc({ system, error_kind: errorKind });
		}
	} catch (err) {
		logger.debug({ err }, "外部调用指标埋点失败");
	}
}

/** 埋尝试级指标（同上：失败不抛出） */
export function emitAttemptMetrics(
	system: string,
	outcome: ExternalAttemptStatus,
	trigger: ExternalAttemptTrigger,
): void {
	try {
		externalCallAttemptsTotal.inc({ system, outcome, trigger });
	} catch (err) {
		logger.debug({ err }, "外部调用尝试指标埋点失败");
	}
}

/** 记录一次调用结束（入队写入 + 指标 + 日志），失败结果不抛错 */
export function writeCallCompletion(
	input: CallCompletionInput,
	trigger: ExternalAttemptTrigger = "auto",
): void {
	const failed = input.status !== "success" && input.status !== "skipped";
	enqueueExternalCallWrite({ type: "call", row: buildCallRow(input) });
	// skipped 表示步骤根本没发出，不产生尝试记录
	if (input.status !== "skipped") {
		enqueueExternalCallWrite({
			type: "attempt",
			row: buildAttemptRow({
				callId: input.callId,
				attemptNo: input.attemptCount,
				trigger,
				status: failed
					? input.status === "canceled"
						? "aborted"
						: "failed"
					: "success",
				startedAt: input.startedAt,
				durationMs: input.durationMs,
				httpStatus: input.httpStatus,
				errorKind: input.errorKind,
				error: input.error,
				responseBody: input.responseBody,
			}),
		});
		emitAttemptMetrics(
			input.options.system,
			failed ? (input.status === "canceled" ? "aborted" : "failed") : "success",
			trigger,
		);
	}
	emitCallMetrics(
		input.options.system,
		input.options.operation,
		input.status,
		input.durationMs,
		input.errorKind,
	);
	logCallOutcome(input);
}

/** 日志分级：成功 debug、可重试失败 warn、终态 error（AGENTS 日志约定） */
function logCallOutcome(input: CallCompletionInput): void {
	const fields = {
		callId: input.callId,
		traceId: input.traceId,
		system: input.options.system,
		operation: input.options.operation,
		status: input.status,
		durationMs: input.durationMs,
		httpStatus: input.httpStatus,
		errorKind: input.errorKind,
		error: input.error,
		...input.options.metadata,
	};
	if (input.status === "success") {
		logger.debug(fields, "外部调用成功");
		return;
	}
	if (input.status === "dead") {
		logger.error(fields, "外部调用失败，转入终态");
		return;
	}
	logger.warn(fields, "外部调用未成功");
}

/** 执行租约到期时刻（随调用下发起算，回收任务据此判定进程中断） */
export function leaseDeadline(from: Date = new Date()): Date {
	return new Date(from.getTime() + EXTERNAL_LEASE_SECONDS * 1000);
}
