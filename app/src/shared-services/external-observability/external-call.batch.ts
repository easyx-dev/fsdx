/**
 * 外部调用记录缓冲写入
 *
 * 调用结束时的落库走批量缓冲（业务路径不为可观测付同步代价），flush 内按
 * `call → attempt → trace` 顺序写以保证外键成立；插入一律附带应用侧生成的 uuid 并
 * `onConflictDoNothing`，使「部分成功后重试整批」不会被主键冲突卡死。
 *
 * 唯一同步写的是 trace 初始行（见 recorder）：链是业务动作级、频率低，同步写换来
 * 「外键必然成立 + 进程中断不产生孤儿 call」。
 */

import { BatchWriter } from "@fsdx/lib/batch-writer";
import { eq } from "drizzle-orm";
import { EXTERNAL_WRITE_BUFFER } from "#/constants/external-call";
import { db } from "#/db/index";
import { externalCall, externalCallAttempt, externalTrace } from "#/db/schema";
import { logger } from "#/shared-services/logger";
import { externalCallWriteFailuresTotal } from "#/shared-services/metrics";
import type { ExternalTraceStatus } from "#/types/external-call";

/** 链汇总回写 */
export interface TraceSummaryPatch {
	status: ExternalTraceStatus;
	callTotal: number;
	callSuccess: number;
	callFailed: number;
	durationMs: number;
}

/** 待写入的条目 */
export type ExternalCallWriteOp =
	| { type: "call"; row: typeof externalCall.$inferInsert }
	| { type: "attempt"; row: typeof externalCallAttempt.$inferInsert }
	| { type: "trace"; id: string; patch: TraceSummaryPatch };

/** 按类型分组后按外键顺序写入 */
async function insertBatch(ops: ExternalCallWriteOp[]): Promise<void> {
	const calls = ops.filter((op) => op.type === "call");
	const attempts = ops.filter((op) => op.type === "attempt");
	const traces = ops.filter((op) => op.type === "trace");

	if (calls.length > 0) {
		await db
			.insert(externalCall)
			.values(calls.map((op) => op.row))
			.onConflictDoNothing();
	}
	if (attempts.length > 0) {
		await db
			.insert(externalCallAttempt)
			.values(attempts.map((op) => op.row))
			.onConflictDoNothing();
	}
	// 汇总回写逐条执行：每行的 set 值不同，无法合并成一条 UPDATE
	for (const op of traces) {
		await db
			.update(externalTrace)
			.set({ ...op.patch, updatedAt: new Date() })
			.where(eq(externalTrace.id, op.id));
	}
}

const writer = new BatchWriter<ExternalCallWriteOp>({
	flushInterval: EXTERNAL_WRITE_BUFFER.flushIntervalMs,
	batchSize: EXTERNAL_WRITE_BUFFER.batchSize,
	maxBufferSize: EXTERNAL_WRITE_BUFFER.maxBufferSize,
	logLabel: "外部调用记录",
	insertFn: insertBatch,
	onEvent: (event) => {
		externalCallWriteFailuresTotal.inc();
		if (event.level === "warn") {
			logger.warn({ label: event.label }, event.message);
			return;
		}
		logger.warn({ err: event.error, label: event.label }, event.message);
	},
});

/** 入队一条待写入记录（不阻塞调用方；缓冲满时丢弃最旧条目并告警） */
export function enqueueExternalCallWrite(op: ExternalCallWriteOp): void {
	writer.push(op);
}

/** 刷入缓冲：关机与手动重试前调用，失败只记指标与日志，不向业务抛 */
export async function flushExternalCalls(): Promise<void> {
	try {
		await writer.flush();
	} catch (err) {
		externalCallWriteFailuresTotal.inc();
		logger.warn({ err }, "外部调用记录刷入失败，缓冲保留待下轮重试");
	}
}

/** 停止定时器并刷入（优雅关闭使用） */
export async function shutdownExternalCallWriter(): Promise<void> {
	try {
		await writer.shutdown();
	} catch (err) {
		externalCallWriteFailuresTotal.inc();
		logger.warn({ err }, "外部调用记录关闭刷入失败");
	}
}
