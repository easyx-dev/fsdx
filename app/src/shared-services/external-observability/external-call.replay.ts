/**
 * 重试引擎：抢占 → 重放（业务重放器 / 请求快照）→ 落结果 / 退避 / 终态 → 告警回调
 *
 * 与 push 的投递执行器同构（条件 UPDATE 抢占保证同一条不会被并发重试两次），
 * 差别是这里同时支持「业务语义重放」与「HTTP 快照重放」，并带执行租约回收。
 */
import { and, asc, eq, isNotNull, lt, lte, sql } from "drizzle-orm";
import {
	EXTERNAL_LEASE_SECONDS,
	EXTERNAL_RETENTION_DAYS,
	EXTERNAL_RETRY_BATCH_LIMIT,
} from "#/constants/external-call";
import { db } from "#/db/index";
import { externalCall, externalCallAttempt, externalTrace } from "#/db/schema";
import { flushExternalCalls } from "#/shared-services/external-observability/external-call.batch";
import { getExternalTargetPolicy } from "#/shared-services/external-observability/external-call.cache";
import {
	classifyError,
	classifyStatus,
	isAbortError,
	parseRetryAfter,
} from "#/shared-services/external-observability/external-call.classify";
import { REDACTED_MASK } from "#/shared-services/external-observability/external-call.redact";
import {
	buildAttemptRow,
	emitAttemptMetrics,
	emitCallMetrics,
	leaseDeadline,
	resolveFailureOutcome,
} from "#/shared-services/external-observability/external-call.rows";
import {
	defaultHttpTransport,
	type HttpTransport,
} from "#/shared-services/external-observability/http-client.server";
import { logger } from "#/shared-services/logger";
import { externalCallRetryQueueDepth } from "#/shared-services/metrics";
import type {
	ExternalAttemptTrigger,
	ExternalCallStatus,
	ExternalReplayContext,
} from "#/types/external-call";
import {
	type ExternalCallHooks as ExternalCallHooksType,
	type ExternalReplayHandler as ExternalReplayHandlerType,
	getObservabilityRegistry,
} from "./external-call.registry";

/**
 * 重放器与告警钩子存在跨 bundle 注册表里（见 external-call.registry）：
 * bootstrap 在 Nitro 入口注册，手动重试的 Server Function 在 SSR 渲染器里执行，
 * 若用模块级变量两者会各持一份——表现为「点重试提示该外部系统未注册重放器」。
 */
export type ExternalReplayHandler = ExternalReplayHandlerType;
export type ExternalCallHooks = ExternalCallHooksType;

/** 注入宿主能力（幂等覆盖，不累积） */
export function setExternalCallHooks(next: ExternalCallHooks): void {
	getObservabilityRegistry().hooks = next;
}

/** 注册业务重放器：同一 system 覆盖注册（bootstrap 每次启动重建） */
export function registerReplayHandler(
	system: string,
	handler: ExternalReplayHandler,
): void {
	getObservabilityRegistry().replayHandlers.set(system, handler);
}

/** 是否已注册重放器（管理端据此置灰重试按钮） */
export function hasReplayHandler(system: string): boolean {
	return getObservabilityRegistry().replayHandlers.has(system);
}

/** 清空重放器（测试用） */
export function resetReplayHandlers(): void {
	getObservabilityRegistry().replayHandlers.clear();
}

/** 记录行 */
type CallRow = typeof externalCall.$inferSelect;

/** 抢占结果 */
export interface RetryResult {
	/** 是否真正执行了（记录已被处理时为 false） */
	executed: boolean;
	status?: ExternalCallStatus;
}

/** 重试前置校验结果：不可重试时给出人话原因 */
export type RetryPrecheck = { ok: true } | { ok: false; reason: string };

/**
 * 校验一条调用能否重试
 * 服务层用它给出可解释的拒绝理由（按钮置灰文案），引擎用它兜住非法调用
 */
export function precheckRetry(
	row: CallRow,
	options: { force?: boolean } = {},
): RetryPrecheck {
	if (row.status === "running")
		return { ok: false, reason: "该调用正在执行中" };
	if (row.status === "skipped") {
		return { ok: false, reason: "该步骤在上游失败时被跳过，从未真正发出调用" };
	}
	if (row.status === "canceled") {
		return { ok: false, reason: "该调用已被取消，请重新发起业务动作" };
	}
	if (row.status === "success" && !options.force) {
		return { ok: false, reason: "该调用已成功，无需重试" };
	}
	if (row.replayMode === "none") {
		return { ok: false, reason: "该调用声明为不可重试（会产生副作用或费用）" };
	}
	if (row.replayMode === "handler" && !hasReplayHandler(row.system)) {
		return { ok: false, reason: `外部系统 ${row.system} 未注册重放器` };
	}
	if (row.replayMode === "http") {
		if (!row.requestSnapshot?.url) {
			return { ok: false, reason: "缺少请求快照，无法重放" };
		}
		if (JSON.stringify(row.requestSnapshot).includes(REDACTED_MASK)) {
			return {
				ok: false,
				reason:
					"请求快照含凭据参数（已脱敏），快照重放不可用，请改用业务重放器",
			};
		}
	}
	return { ok: true };
}

/**
 * 抢占一条记录：把状态推到 running 并占住租约
 *
 * `ignoreSchedule` 用于手动重试——退避时间只约束自动重试，
 * 用户明确点了「重试」就该立刻执行，而不是提示「还没到时间」。
 */
async function claim(
	callId: string,
	statuses: ExternalCallStatus[],
	force: boolean,
	ignoreSchedule: boolean,
): Promise<CallRow | undefined> {
	const now = new Date();
	const allow = force
		? Array.from(new Set([...statuses, "success"]))
		: statuses;
	const allowList = sql.join(
		allow.map((status) => sql`${status}`),
		sql`, `,
	);
	const condition = sql`${externalCall.id} = ${callId} and ${externalCall.status} in (${allowList})`;
	// 手动重试不带时间约束；自动重试必须等到退避到期
	const where = ignoreSchedule
		? condition
		: sql`${condition} and (${externalCall.nextRetryAt} is null or ${externalCall.nextRetryAt} <= ${now})`;
	const [row] = await db
		.update(externalCall)
		.set({
			status: "running",
			attemptCount: sql`${externalCall.attemptCount} + 1`,
			leaseExpiresAt: leaseDeadline(now),
			nextRetryAt: null,
		})
		.where(where)
		.returning();
	return row;
}

/** 执行体：按重放模式把请求重新发出去 */
async function replayRequest(
	row: CallRow,
	ctx: ExternalReplayContext,
	transport: HttpTransport,
): Promise<{ httpStatus?: number; retryAfterSeconds?: number | null }> {
	if (row.replayMode === "handler") {
		const handler = getObservabilityRegistry().replayHandlers.get(row.system);
		if (!handler) throw new Error(`外部系统 ${row.system} 未注册重放器`);
		await handler(ctx);
		return {};
	}
	const snapshot = row.requestSnapshot;
	if (!snapshot?.url) throw new Error("缺少请求快照，无法重放");
	const body =
		snapshot.body === undefined
			? undefined
			: typeof snapshot.body === "string"
				? snapshot.body
				: JSON.stringify(snapshot.body);
	const response = await transport({
		method: snapshot.method ?? row.method ?? "GET",
		url: snapshot.url,
		headers: snapshot.headers ?? {},
		body,
	});
	if (!response.ok) {
		const err = new Error(`HTTP ${response.status}`) as Error & {
			retryAfterSeconds?: number | null;
			httpStatus?: number;
			errorKind?: string;
		};
		err.httpStatus = response.status;
		err.errorKind = classifyStatus(response.status);
		err.retryAfterSeconds = parseRetryAfter(
			response.headers.get("retry-after"),
		);
		throw err;
	}
	return { httpStatus: response.status };
}

/**
 * 重试成功后回填链汇总：失败计数减一、成功计数加一，失败清零则链转为成功
 * `previousStatus` 必须是抢占前的状态——抢占已把行改成 running，用抢占后的状态会漏记
 */
async function adjustTraceAfterRetry(
	traceId: string | null,
	previousStatus: ExternalCallStatus,
): Promise<void> {
	if (!traceId || (previousStatus !== "failed" && previousStatus !== "dead")) {
		return;
	}
	await db
		.update(externalTrace)
		.set({
			callFailed: sql`greatest(${externalTrace.callFailed} - 1, 0)`,
			callSuccess: sql`${externalTrace.callSuccess} + 1`,
			status: sql`case when ${externalTrace.callFailed} - 1 <= 0 then 'success' else 'partial' end`,
			updatedAt: new Date(),
		})
		.where(eq(externalTrace.id, traceId));
}

/** 把失败的调用记录还原成采集入口所需的选项（重放与补写尝试记录共用） */
/** 单次重试的执行与落库 */
async function executeRetry(
	row: CallRow,
	options: {
		trigger: ExternalAttemptTrigger;
		operator?: { id: string; name: string };
		transport?: HttpTransport;
		/** 抢占前的状态：用于回填链汇总（抢占已把行改成 running） */
		previousStatus: ExternalCallStatus;
	},
): Promise<RetryResult> {
	const startedAt = new Date();
	const attemptNo = row.attemptCount;
	const replayContext: ExternalReplayContext = {
		callId: row.id,
		attemptNo,
		key: row.replayKey ?? undefined,
		payload: row.replayPayload ?? undefined,
		idempotencyKey: row.idempotencyKey ?? undefined,
		trigger: options.trigger,
	};

	let outcome: { httpStatus?: number; retryAfterSeconds?: number | null };
	try {
		outcome = await replayRequest(
			row,
			replayContext,
			options.transport ?? defaultHttpTransport,
		);
	} catch (err) {
		const status = await settleFailure(row, err, {
			durationMs: Date.now() - startedAt.getTime(),
			trigger: options.trigger,
			operator: options.operator,
			startedAt,
		});
		return { executed: true, status };
	}

	// 重放已经生效：此后即便落库失败也不能把这次调用记成失败——
	// 那会把一次真实成功的上游动作标成待重试，再点重试就是重复副作用
	try {
		await settleSuccess(row, {
			durationMs: Date.now() - startedAt.getTime(),
			httpStatus: outcome.httpStatus,
			trigger: options.trigger,
			operator: options.operator,
			startedAt,
			previousStatus: options.previousStatus,
		});
	} catch (err) {
		logger.error(
			{ err, callId: row.id },
			"重试已执行成功，但结果落库失败（记录待回收任务修正）",
		);
	}
	return { executed: true, status: "success" };
}

/** 重试成功：更新调用行 + 补尝试记录 + 指标 + 回填链汇总 */
async function settleSuccess(
	row: CallRow,
	input: {
		durationMs: number;
		httpStatus?: number;
		trigger: ExternalAttemptTrigger;
		operator?: { id: string; name: string };
		startedAt: Date;
		previousStatus: ExternalCallStatus;
	},
): Promise<void> {
	await db
		.update(externalCall)
		.set({
			status: "success",
			errorKind: null,
			lastError: null,
			nextRetryAt: null,
			leaseExpiresAt: null,
			retryAfterSeconds: null,
			// 业务重放拿不到 HTTP 响应：清掉上一次失败留下的状态码，避免「成功但显示 500」
			httpStatus:
				input.httpStatus ?? (row.replayMode === "http" ? row.httpStatus : null),
			durationMs: input.durationMs,
		})
		.where(eq(externalCall.id, row.id));
	await db.insert(externalCallAttempt).values(
		buildAttemptRow({
			callId: row.id,
			attemptNo: row.attemptCount,
			trigger: input.trigger,
			status: "success",
			startedAt: input.startedAt,
			durationMs: input.durationMs,
			httpStatus: input.httpStatus ?? row.httpStatus ?? undefined,
			operator: input.operator,
		}),
	);
	emitAttemptMetrics(row.system, "success", input.trigger);
	emitCallMetrics(row.system, row.operation, "success", input.durationMs);
	await adjustTraceAfterRetry(row.traceId, input.previousStatus);
	logger.info(
		{
			callId: row.id,
			system: row.system,
			operation: row.operation,
			trigger: input.trigger,
		},
		"外部调用重试成功",
	);
}

/** 重试失败：更新调用行 + 补尝试记录 + 指标 + 终态告警 */
async function settleFailure(
	row: CallRow,
	err: unknown,
	input: {
		durationMs: number;
		trigger: ExternalAttemptTrigger;
		operator?: { id: string; name: string };
		startedAt: Date;
	},
): Promise<ExternalCallStatus> {
	if (isAbortError(err)) {
		await db
			.update(externalCall)
			.set({ status: "canceled", leaseExpiresAt: null })
			.where(eq(externalCall.id, row.id));
		return "canceled";
	}
	const errorKind = resolveReplayErrorKind(err);
	const error = err instanceof Error ? err.message : String(err);
	const retryAfterSeconds = readRetryAfter(err);
	const policy = await getExternalTargetPolicy(row.system);
	const outcome = resolveFailureOutcome({
		errorKind,
		attemptCount: row.attemptCount,
		maxAttempts: row.maxAttempts,
		policy,
		replayMode: row.replayMode,
		retryAfterSeconds,
	});
	await db
		.update(externalCall)
		.set({
			status: outcome.status,
			errorKind,
			lastError: error.slice(0, 2000),
			retryAfterSeconds,
			nextRetryAt: outcome.nextRetryAt,
			leaseExpiresAt: null,
			durationMs: input.durationMs,
		})
		.where(eq(externalCall.id, row.id));
	await db.insert(externalCallAttempt).values(
		buildAttemptRow({
			callId: row.id,
			attemptNo: row.attemptCount,
			trigger: input.trigger,
			status: "failed",
			startedAt: input.startedAt,
			durationMs: input.durationMs,
			httpStatus: readHttpStatus(err),
			errorKind,
			error,
			operator: input.operator,
		}),
	);
	emitAttemptMetrics(row.system, "failed", input.trigger);
	emitCallMetrics(
		row.system,
		row.operation,
		outcome.status,
		input.durationMs,
		errorKind,
	);
	const logFields = {
		callId: row.id,
		system: row.system,
		operation: row.operation,
		errorKind,
		attemptCount: row.attemptCount,
		maxAttempts: row.maxAttempts,
		status: outcome.status,
		trigger: input.trigger,
		error,
	};
	if (outcome.status === "dead") {
		logger.error(logFields, "外部调用重试失败，转入终态");
		if (policy.alertOnFailure) {
			getObservabilityRegistry().hooks.onCallDead?.({
				callId: row.id,
				traceId: row.traceId,
				system: row.system,
				operation: row.operation,
				errorKind,
				error,
				attemptCount: row.attemptCount,
			});
		}
	} else {
		logger.warn(logFields, "外部调用重试失败，等待下次重试");
	}
	return outcome.status;
}

/** 重放错误的归因（HTTP 重放会把状态码挂在 error 上） */
function resolveReplayErrorKind(err: unknown) {
	if (typeof err === "object" && err !== null) {
		const kind = (err as { errorKind?: unknown }).errorKind;
		if (typeof kind === "string")
			return kind as ReturnType<typeof classifyError>;
	}
	return classifyError(err);
}

/** 读取错误上挂的 HTTP 状态码 */
function readHttpStatus(err: unknown): number | undefined {
	if (typeof err === "object" && err !== null) {
		const status = (err as { httpStatus?: unknown }).httpStatus;
		if (typeof status === "number") return status;
	}
	return undefined;
}

/** 读取错误上挂的 Retry-After 秒数 */
function readRetryAfter(err: unknown): number | null {
	if (typeof err === "object" && err !== null) {
		const value = (err as { retryAfterSeconds?: unknown }).retryAfterSeconds;
		if (typeof value === "number") return value;
	}
	return null;
}

/** 重试单条调用（管理端手动重试 / 定时任务自动重试共用） */
export async function retryExternalCall(
	callId: string,
	options: {
		trigger?: ExternalAttemptTrigger;
		operator?: { id: string; name: string };
		force?: boolean;
		transport?: HttpTransport;
	} = {},
): Promise<RetryResult> {
	// 先刷缓冲：刚结束的调用可能还在写入队列里，直接查会查不到
	await flushExternalCalls();
	const [row] = await db
		.select()
		.from(externalCall)
		.where(eq(externalCall.id, callId))
		.limit(1);
	if (!row) throw new Error("调用记录不存在");
	const precheck = precheckRetry(row, { force: options.force });
	if (!precheck.ok) throw new Error(precheck.reason);
	const claimed = await claim(
		callId,
		row.status === "dead"
			? ["dead"]
			: row.status === "success"
				? []
				: ["failed"],
		Boolean(options.force),
		// 手动重试不受退避时间约束；自动重试必须等到期
		(options.trigger ?? "manual") === "manual",
	);
	// 抢占失败说明已被别处处理（或未到重试时间）
	if (!claimed) return { executed: false };
	return executeRetry(claimed, {
		trigger: options.trigger ?? "manual",
		operator: options.operator,
		transport: options.transport,
		previousStatus: row.status,
	});
}

/** 重试一条链上所有失败步骤 */
export async function retryTraceFailures(
	traceId: string,
	options: {
		operator?: { id: string; name: string };
		transport?: HttpTransport;
	} = {},
): Promise<{ attempted: number; succeeded: number }> {
	await flushExternalCalls();
	const rows = await db
		.select({ id: externalCall.id })
		.from(externalCall)
		.where(
			and(eq(externalCall.traceId, traceId), eq(externalCall.status, "failed")),
		)
		.orderBy(asc(externalCall.stepIndex));
	let succeeded = 0;
	for (const row of rows) {
		try {
			const result = await retryExternalCall(row.id, {
				trigger: "manual",
				operator: options.operator,
				transport: options.transport,
			});
			if (result.status === "success") succeeded += 1;
		} catch (err) {
			logger.warn({ err, callId: row.id }, "链路批量重试中的单条重试失败");
		}
	}
	return { attempted: rows.length, succeeded };
}

/**
 * 回收执行中断的调用：running 且租约已过期 → 判为失败并重新排队
 *
 * 没有这一步，进程崩溃或重启会让调用永久卡在 running，既不重试也不告警。
 */
export async function reclaimStuckCalls(): Promise<number> {
	const now = new Date();
	const rows = await db
		.update(externalCall)
		.set({
			// 声明为不可重试的调用直接进终态，避免回收后又被打回重试队列
			status: sql`case when ${externalCall.replayMode} = 'none' then 'dead' else 'failed' end`,
			leaseExpiresAt: null,
			errorKind: "unknown",
			lastError: "执行超时未回写（进程中断或租约过期），已重新排队",
			nextRetryAt: now,
		})
		.where(
			and(
				eq(externalCall.status, "running"),
				isNotNull(externalCall.leaseExpiresAt),
				lt(externalCall.leaseExpiresAt, now),
			),
		)
		.returning({ id: externalCall.id, system: externalCall.system });
	if (rows.length === 0) return 0;
	await db.insert(externalCallAttempt).values(
		rows.map((row) => ({
			callId: row.id,
			// 0 表示非真实发出的尝试：这是回收任务补写的「执行中断」记录
			attemptNo: 0,
			trigger: "auto" as ExternalAttemptTrigger,
			status: "aborted" as const,
			error: "执行中断（租约过期），已重新排队",
		})),
	);
	logger.warn(
		{ count: rows.length, leaseSeconds: EXTERNAL_LEASE_SECONDS },
		"回收执行中断的外部调用",
	);
	return rows.length;
}

/** 僵死链路的判定阈值：正常链路以秒计，15 分钟必然没有后续步骤 */
const STALE_TRACE_MINUTES = 15;

/**
 * 收尾僵死的调用链：进程在链路中途退出时，trace 会永久停留在 running
 *
 * 阈值取 15 分钟（而非小时级）：链是业务动作级、正常以秒计，
 * 过长的「执行中」会让管理端把异常当成进行中。
 */
export async function closeStaleTraces(): Promise<number> {
	const cutoff = new Date(Date.now() - STALE_TRACE_MINUTES * 60 * 1000);
	// 一步都没产生的僵死链（空投递 / 进程在首个调用前中断）直接删掉，保留只是噪声。
	// 判据必须看子表而不是 call_total：后者只在 finish 时回写，进行中的链恒为 0，
	// 用它会误删「已记录步骤但尚未收尾」的链，并把子记录的外键置空。
	await db
		.delete(externalTrace)
		.where(
			and(
				eq(externalTrace.status, "running"),
				lt(externalTrace.createdAt, cutoff),
				sql`not exists (select 1 from ${externalCall} where ${externalCall.traceId} = ${externalTrace.id})`,
			),
		);
	const rows = await db
		.update(externalTrace)
		.set({ status: "failed", updatedAt: new Date() })
		.where(
			and(
				eq(externalTrace.status, "running"),
				lt(externalTrace.createdAt, cutoff),
			),
		)
		.returning({ id: externalTrace.id });
	if (rows.length > 0) {
		logger.warn(
			{ count: rows.length, staleMinutes: STALE_TRACE_MINUTES },
			"收尾僵死的调用链",
		);
	}
	return rows.length;
}

/** 到期待重试的条件：failed 且已到重试时间（无排队时间视为立即到期） */
function dueCondition(now: Date) {
	return sql`${externalCall.status} = 'failed'
		and (${externalCall.nextRetryAt} is null or ${externalCall.nextRetryAt} <= ${now})`;
}

/** 重试所有到期的失败调用（定时任务入口） */
export async function retryDueExternalCalls(
	limit: number = EXTERNAL_RETRY_BATCH_LIMIT,
): Promise<{ processed: number; succeeded: number; failed: number }> {
	await reclaimStuckCalls();
	await closeStaleTraces();
	const now = new Date();
	const dueTotal = await db.$count(
		db.select().from(externalCall).where(dueCondition(now)),
	);
	try {
		externalCallRetryQueueDepth.set(dueTotal);
	} catch (err) {
		logger.debug({ err }, "重试队列长度指标埋点失败");
	}

	const rows = await db
		.select({ id: externalCall.id, system: externalCall.system })
		.from(externalCall)
		.where(dueCondition(now))
		.orderBy(asc(externalCall.nextRetryAt))
		.limit(limit);

	let succeeded = 0;
	let failed = 0;
	for (const row of rows) {
		try {
			const result = await retryExternalCall(row.id, { trigger: "auto" });
			if (result.status === "success") succeeded += 1;
			else if (result.executed) failed += 1;
		} catch (err) {
			failed += 1;
			logger.warn({ err, callId: row.id }, "自动重试单条调用失败");
		}
	}
	return { processed: rows.length, succeeded, failed };
}

/** 清理保留期外的调用记录与链路（尝试记录随调用级联删除） */
export async function cleanupExternalCalls(): Promise<{
	calls: number;
	traces: number;
}> {
	const cutoff = new Date(
		Date.now() - EXTERNAL_RETENTION_DAYS * 24 * 60 * 60 * 1000,
	);
	const calls = await db.$count(
		db.select().from(externalCall).where(lte(externalCall.createdAt, cutoff)),
	);
	if (calls > 0) {
		await db.delete(externalCall).where(lte(externalCall.createdAt, cutoff));
	}
	const traces = await db.$count(
		db.select().from(externalTrace).where(lte(externalTrace.createdAt, cutoff)),
	);
	if (traces > 0) {
		await db.delete(externalTrace).where(lte(externalTrace.createdAt, cutoff));
	}
	return { calls, traces };
}
