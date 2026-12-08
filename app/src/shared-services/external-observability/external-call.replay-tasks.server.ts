/**
 * 外部调用重试的定时任务：租约回收、陈旧链路收口、到期重试、过期清理
 *
 * 与重试引擎（external-call.replay）分离——本模块只做扫描与批量收口，不含单条重放逻辑。
 */
import { and, asc, eq, isNotNull, lt, lte, sql } from "drizzle-orm";
import {
	EXTERNAL_LEASE_SECONDS,
	EXTERNAL_RETENTION_DAYS,
	EXTERNAL_RETRY_BATCH_LIMIT,
} from "#/constants/external-call";
import { db } from "#/db/index";
import { externalCall, externalCallAttempt, externalTrace } from "#/db/schema";
import { logger } from "#/shared-services/logger";
import { externalCallRetryQueueDepth } from "#/shared-services/metrics";
import type { ExternalAttemptTrigger } from "#/types/external-call";
import { retryExternalCall } from "./external-call.replay";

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
