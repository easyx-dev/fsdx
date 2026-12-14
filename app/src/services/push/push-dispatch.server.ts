/**
 * 投递执行器：抢占一条投递记录 → 调适配器 → 落结果 / 退避 / 终态 → 埋指标与回调
 *
 * 指标与日志集中在此（适配器只返回结构化结果），新增渠道不会漏埋。
 * 抢占用「带条件的 UPDATE ... RETURNING」保证同一记录不会被并发重试两次。
 */
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "#/db/index";
import { pushDelivery } from "#/db/schema";
import { recordExternalCall } from "#/shared-services/external-observability";
import { logger } from "#/shared-services/logger";
import {
	pushChannelFailuresTotal,
	pushDeliveryDurationSeconds,
	pushDeliveryTotal,
	pushQueueWaitSeconds,
} from "#/shared-services/metrics";
import { type PushErrorKind, RETRYABLE_ERROR_KINDS } from "#/types/push";
import { maskAddress } from "#/utils/mask";
import {
	type AdapterChannel,
	type AdapterResult,
	dispatchToAdapter,
} from "./adapters";
import { PUSH_DELIVERY } from "./push.constants";
import { getPolicyByCode } from "./push-config.server";
import { backoffDelaySeconds } from "./push-render";

/** 投递行 */
type DeliveryRow = typeof pushDelivery.$inferSelect;

/** 宿主可注入的回调：由编排层接线到运维通知 */
export interface PushHooks {
	/** 投递转入终态失败（dead）时回调 */
	onDeliveryDead?: (info: {
		deliveryId: string;
		scene: string;
		channelCode: string;
		channelType: string;
		errorKind: string | undefined;
		error: string | undefined;
		attempts: number;
	}) => void;
	/** 场景阶梯对某接收人全部失败时回调 */
	onSceneExhausted?: (info: { scene: string; recipient: string }) => void;
}

let hooks: PushHooks = {};

/** 注入宿主能力（幂等覆盖，不累积） */
export function setPushHooks(next: PushHooks): void {
	hooks = next;
}

/** 触发场景耗尽回调（阶梯对某接收人全部失败时由 send 调用） */
export function fireSceneExhausted(info: {
	scene: string;
	recipient: string;
}): void {
	hooks.onSceneExhausted?.(info);
}

/** 以 `channel:{code}` 存储的端点接收人 */
export function isEndpointRecipient(recipient: string): boolean {
	return recipient.startsWith("channel:");
}

/** 从投递记录的 recipient 还原接收人形态 */
export function parseRecipient(
	recipient: string,
):
	| { kind: "email"; address: string }
	| { kind: "sms"; address: string }
	| { kind: "endpoint" } {
	if (isEndpointRecipient(recipient)) return { kind: "endpoint" };
	if (recipient.includes("@")) return { kind: "email", address: recipient };
	return { kind: "sms", address: recipient };
}

/**
 * 抢占一条待投递记录
 *
 * 条件是 `status IN (pending, failed)` 且（无重试时间或已到期）；返回 undefined 表示已被别处处理。
 */
async function claim(deliveryId: string): Promise<DeliveryRow | undefined> {
	const now = new Date();
	const [claimed] = await db
		.update(pushDelivery)
		.set({
			status: "sending",
			attempts: sql`${pushDelivery.attempts} + 1`,
			updatedAt: now,
		})
		.where(
			and(
				eq(pushDelivery.id, deliveryId),
				inArray(pushDelivery.status, ["pending", "failed"]),
				or(
					isNull(pushDelivery.nextRetryAt),
					lte(pushDelivery.nextRetryAt, now),
				),
			),
		)
		.returning();
	return claimed;
}

/** 一次投递的执行结果 */
export interface AttemptResult {
	/** 是否真正执行了这次投递（记录已被别处处理时为 false） */
	executed: boolean;
	/** 执行后的状态（未执行时为 undefined） */
	status?: "success" | "failed" | "dead";
}

/**
 * 执行一条投递（抢占成功后调用适配器并落结果）
 *
 * 失败转到终态时按该场景策略的 `alertOnFailure` 决定是否外流告警——
 * 运维策略的该开关为 false，正是「运维通知自身失败不再递归告警」的结构性保证。
 */
export async function attemptDelivery(
	deliveryId: string,
	channel: AdapterChannel,
): Promise<AttemptResult> {
	const row = await claim(deliveryId);
	if (!row) return { executed: false };

	const startedAt = Date.now();
	// 入队到发出的等待：P90 变长即说明积压
	pushQueueWaitSeconds.observe(
		Math.max(0, (startedAt - row.createdAt.getTime()) / 1000),
		{ scene: row.scene },
	);

	const result = await dispatchToAdapter({
		channel,
		recipient: parseRecipient(row.recipient),
		title: row.title ?? undefined,
		content: row.content ?? "",
		format: row.payload?.format,
		templateCode: row.payload?.templateCode,
		variables: row.payload?.variables,
	});
	const durationMs = Date.now() - startedAt;

	if (result.ok) {
		await persistDeliverySuccess(row, channel, result, durationMs);
		return { executed: true, status: "success" };
	}

	const plan = planFailure(row, result.errorKind ?? "unknown");
	await persistDeliveryFailure(row, channel, result, plan, durationMs);
	if (plan.status === "dead") {
		await notifyDeadDelivery(row, channel, result, plan.errorKind);
	}
	return { executed: true, status: plan.status };
}

/** 失败后的处置计划：终态，或安排一次重试 */
interface FailurePlan {
	errorKind: PushErrorKind;
	status: "failed" | "dead";
	nextRetryAt: Date | null;
}

/** 判定失败归因后的下一步状态与重试时间（仅可重试归因且未达尝试上限才安排重试） */
function planFailure(row: DeliveryRow, errorKind: PushErrorKind): FailurePlan {
	const retryable =
		RETRYABLE_ERROR_KINDS.includes(errorKind) && row.attempts < row.maxAttempts;
	return {
		errorKind,
		status: retryable ? "failed" : "dead",
		nextRetryAt: retryable
			? new Date(Date.now() + backoffDelaySeconds(row.attempts) * 1000)
			: null,
	};
}

/** 落成功结果：指标 → 外部调用记录 → 状态回写 */
async function persistDeliverySuccess(
	row: DeliveryRow,
	channel: AdapterChannel,
	result: AdapterResult,
	durationMs: number,
): Promise<void> {
	pushDeliveryTotal.inc({
		channel: channel.code,
		scene: row.scene,
		status: "success",
	});
	pushDeliveryDurationSeconds.observe(durationMs / 1000, {
		channel: channel.code,
	});
	// 外部调用观测：成功与失败都入库（失败含归因与响应摘要），重放交由 push 的投递重发
	recordExternalCall({
		system: `push.${channel.type}`,
		operation: "push.delivery",
		kind: "http",
		method: "POST",
		url: `push://${channel.code}`,
		replay: { mode: "handler", key: row.id, payload: { deliveryId: row.id } },
		duration: durationMs,
		success: true,
		status: result.httpStatus,
		responseBody: result.responseBody,
		metadata: {
			deliveryId: row.id,
			batchId: row.batchId,
			scene: row.scene,
			attempt: row.attempts,
		},
	});
	await db
		.update(pushDelivery)
		.set({
			status: "success",
			nextRetryAt: null,
			durationMs,
			responseStatus: result.httpStatus ?? null,
			responseBody: result.responseBody ?? null,
			lastError: null,
			errorKind: null,
			updatedAt: new Date(),
		})
		.where(eq(pushDelivery.id, row.id));
}

/** 失败也要进外部调用记录：否则「失败了什么、失败几次」只能靠日志猜 */
function recordFailureCall(
	row: DeliveryRow,
	channel: AdapterChannel,
	result: AdapterResult,
	plan: FailurePlan,
	durationMs: number,
): void {
	recordExternalCall({
		system: `push.${channel.type}`,
		operation: "push.delivery",
		kind: "http",
		method: "POST",
		url: `push://${channel.code}`,
		replay: { mode: "handler", key: row.id, payload: { deliveryId: row.id } },
		duration: durationMs,
		success: false,
		status: result.httpStatus,
		error: result.error,
		responseBody: result.responseBody,
		metadata: {
			deliveryId: row.id,
			batchId: row.batchId,
			scene: row.scene,
			attempt: row.attempts,
			errorKind: plan.errorKind,
		},
	});
}

/** 失败日志的公共载荷（接收地址脱敏：日志文件的读取面比管理端更广） */
function buildFailureLogPayload(
	row: DeliveryRow,
	channel: AdapterChannel,
	plan: FailurePlan,
	result: AdapterResult,
	durationMs: number,
) {
	return {
		recipient: maskAddress(row.recipient),
		deliveryId: row.id,
		batchId: row.batchId,
		scene: row.scene,
		channel: channel.code,
		channelType: channel.type,
		attempt: row.attempts,
		maxAttempts: row.maxAttempts,
		errorKind: plan.errorKind,
		status: plan.status,
		durationMs,
		httpStatus: result.httpStatus,
	};
}

/** 把失败状态与归因回写到投递记录 */
async function writeFailureState(
	row: DeliveryRow,
	plan: FailurePlan,
	result: AdapterResult,
	durationMs: number,
): Promise<void> {
	await db
		.update(pushDelivery)
		.set({
			status: plan.status,
			nextRetryAt: plan.nextRetryAt,
			lastError: result.error?.slice(0, 2000) ?? null,
			errorKind: plan.errorKind,
			durationMs,
			responseStatus: result.httpStatus ?? null,
			responseBody: result.responseBody ?? null,
			updatedAt: new Date(),
		})
		.where(eq(pushDelivery.id, row.id));
}

/** 落失败结果：外部调用记录 → 指标 → 分级日志 → 状态回写 */
async function persistDeliveryFailure(
	row: DeliveryRow,
	channel: AdapterChannel,
	result: AdapterResult,
	plan: FailurePlan,
	durationMs: number,
): Promise<void> {
	recordFailureCall(row, channel, result, plan, durationMs);

	pushDeliveryTotal.inc({
		channel: channel.code,
		scene: row.scene,
		status: plan.status,
	});
	pushChannelFailuresTotal.inc({
		channel: channel.code,
		reason: plan.errorKind,
	});
	pushDeliveryDurationSeconds.observe(durationMs / 1000, {
		channel: channel.code,
	});

	// 可重试失败是过程态记 warn，转终态才是需要人介入的错误
	const logPayload = buildFailureLogPayload(
		row,
		channel,
		plan,
		result,
		durationMs,
	);
	if (plan.status === "dead") {
		logger.error(
			{ ...logPayload, error: result.error },
			"推送投递失败，转入终态",
		);
	} else {
		logger.warn(
			{ ...logPayload, error: result.error, nextRetryAt: plan.nextRetryAt },
			"推送投递失败，等待重试",
		);
	}

	await writeFailureState(row, plan, result, durationMs);
}

/** 终态失败的回调出口：场景关闭失败告警时只留一条 debug，不外流运维通知 */
async function notifyDeadDelivery(
	row: DeliveryRow,
	channel: AdapterChannel,
	result: AdapterResult,
	errorKind: PushErrorKind,
): Promise<void> {
	const alertsEnabled = await isFailureAlertEnabled(row.scene);
	if (!alertsEnabled) {
		logger.debug(
			{ deliveryId: row.id, scene: row.scene },
			"该场景已关闭失败告警，跳过运维通知",
		);
		return;
	}
	hooks.onDeliveryDead?.({
		deliveryId: row.id,
		scene: row.scene,
		channelCode: channel.code,
		channelType: channel.type,
		errorKind,
		error: result.error,
		attempts: row.attempts,
	});
}

/**
 * 该场景是否允许失败告警
 *
 * 读策略上的 `alertOnFailure`：`ops-default` 恒为 false（防递归）；
 * 测试发送（`scene: "test"`）没有策略，也不该惊动运维。
 */
async function isFailureAlertEnabled(scene: string): Promise<boolean> {
	if (scene === "test") return false;
	const policy = await getPolicyByCode(scene);
	return policy?.alertOnFailure ?? true;
}

/** 清理终态投递记录（保留 RETENTION_DAYS 天），返回删除条数 */
export async function cleanupDeliveries(): Promise<number> {
	const cutoff = new Date(
		Date.now() - PUSH_DELIVERY.RETENTION_DAYS * 24 * 60 * 60 * 1000,
	);
	const where = and(
		inArray(pushDelivery.status, ["success", "dead"]),
		lte(pushDelivery.createdAt, cutoff),
	);
	const count = await db.$count(db.select().from(pushDelivery).where(where));
	if (count === 0) return 0;
	await db.delete(pushDelivery).where(where);
	return count;
}
