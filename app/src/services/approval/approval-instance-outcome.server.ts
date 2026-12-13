/**
 * 审批实例的终态回写：主体结论合并、业务回写与企业 webhook
 *
 * 「多条流程合并成一个主体结论」的优先级定义在本模块；
 * 独立成模块是因为它是唯一需要跨实例聚合的逻辑，与单实例流转无关。
 */

import type { ApprovalInstanceResult } from "@fsdx/approval/schema";
import { and, eq, isNotNull, isNull, or } from "drizzle-orm";
import { db } from "#/db/index";
import { approvalInstance } from "#/db/schema";
import { getSigningSecret } from "#/services/api-client/api-client.server";
import { notifyOps } from "#/services/notify/notify-ops.server";
import { runApprovalChains } from "./approval-chain.server";
import {
	type ApprovalInstanceRow,
	getApprovalInstanceRow,
} from "./approval-instance-core.server";
import {
	ensureApprovalSubjectAdapters,
	getApprovalSubjectAdapter,
} from "./approval-subject.server";
import { sendApprovalWebhook } from "./approval-webhook.server";

/** 终态 webhook：外部系统据此更新自己的单据状态 */
async function dispatchFinishedWebhook(
	instance: ApprovalInstanceRow,
): Promise<void> {
	if (!instance.callbackUrl) return;
	const secret = await getSigningSecret(instance.callbackClientId);
	await sendApprovalWebhook({
		url: instance.callbackUrl,
		secret,
		payload: {
			event: "instance.finished",
			// 同一实例同一结果同一轮次视为同一事件，重投保持一致
			eventId: `${instance.id}:${instance.result ?? "finished"}:${instance.round}`,
			occurredAt: new Date().toISOString(),
			instanceId: instance.id,
			subjectType: instance.subjectType,
			subjectId: instance.subjectId,
			title: instance.subjectTitle,
			result: instance.result ?? undefined,
			values: instance.currentSnapshot,
		},
	});
}

/**
 * 多条流程全部结束后，主体该落到哪个终态
 *
 * 只有「全部通过」才算通过；只要有一条退回或撤回，主体就必须回到可编辑态
 * （表单靠 returned 打开「修改并重提」入口），否则用户再也改不了这张单据；
 * 都没有可编辑诉求时，再按终止透传。这个优先级顺序就是主体状态机的唯一定义。
 */
function mergeTerminalResult(
	results: readonly (ApprovalInstanceResult | null)[],
): ApprovalInstanceResult {
	if (results.includes("returned") || results.includes("withdrawn")) {
		return "returned";
	}
	if (results.includes("canceled")) return "canceled";
	return "approved";
}

/**
 * 主体维度的合并结论
 *
 * 同一主体可能并发多条流程（allowMultiple）：任一驳回即主体驳回，
 * 仍有在途流程时先不回写，全部结束后按终态优先级合并。
 *
 * 合并范围限定「与本次提交时间上重叠的那一批」：退回/撤回后重提是新建实例，
 * 历史轮次的终态若一并参与合并，旧的 returned/canceled/rejected 会永久压制新单据
 * （新单据通过了也写不回 approved）。锚点取最早的在途实例，凡在该锚点之后提交、
 * 或在该锚点之后才结束的实例都算同一批。
 */
async function resolveSubjectOutcome(
	instance: ApprovalInstanceRow,
): Promise<ApprovalInstanceResult | null> {
	const rows = await db
		.select({
			status: approvalInstance.status,
			result: approvalInstance.result,
			submittedAt: approvalInstance.submittedAt,
			completedAt: approvalInstance.completedAt,
		})
		.from(approvalInstance)
		.where(
			and(
				eq(approvalInstance.subjectType, instance.subjectType),
				eq(approvalInstance.subjectId, instance.subjectId),
			),
		);
	const pending = rows.filter((row) => row.status !== "finished");
	const anchor =
		pending.length > 0
			? new Date(Math.min(...pending.map((row) => row.submittedAt.getTime())))
			: instance.submittedAt;
	const batch = rows.filter(
		(row) =>
			row.submittedAt.getTime() >= anchor.getTime() ||
			Boolean(row.completedAt && row.completedAt.getTime() >= anchor.getTime()),
	);
	if (batch.some((row) => row.result === "rejected")) return "rejected";
	if (batch.some((row) => row.status !== "finished")) return null;
	return mergeTerminalResult(batch.map((row) => row.result));
}

/**
 * 终态回写业务；失败留标记与告警，由定时任务补偿
 *
 * 状态流转侧（启动 / 重提 / 撤回 / 终止）在终态时都要它把结论落到业务主体，故对外导出。
 */
export async function syncOutcome(
	instance: ApprovalInstanceRow,
): Promise<void> {
	if (instance.status !== "finished" || !instance.result) return;
	const merged = await resolveSubjectOutcome(instance);
	// 其它流程仍在进行时不回写，等最后一条结束再落主体结论
	if (!merged) return;
	await ensureApprovalSubjectAdapters();
	const adapter = getApprovalSubjectAdapter(instance.subjectType);
	if (!adapter) {
		await db
			.update(approvalInstance)
			.set({ outcomeSyncError: `未接入主体类型：${instance.subjectType}` })
			.where(eq(approvalInstance.id, instance.id));
		return;
	}
	try {
		await adapter.applyOutcome(instance.subjectId, merged, {
			instanceId: instance.id,
			round: instance.round,
			actorId: null,
			actorKind: "system",
		});
		await db
			.update(approvalInstance)
			.set({
				outcomeSyncError: null,
				outcomeSyncedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(eq(approvalInstance.id, instance.id));
		await dispatchFinishedWebhook(instance);
		// 终态回写成功后执行跨表单编排：失败不影响源单据，由补偿任务重试
		await runApprovalChains(instance.id);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await db
			.update(approvalInstance)
			.set({ outcomeSyncError: message })
			.where(eq(approvalInstance.id, instance.id));
		notifyOps({
			eventKey: "approval-outcome-sync-failed",
			title: "审批终态回写业务失败",
			content: `实例 ${instance.id}（${instance.subjectTitle}）：${message}`,
		});
	}
}

/** 供任务 / 超时服务在终态变化后触发业务回写 */
export async function syncApprovalOutcomeForInstance(
	instanceId: string,
): Promise<void> {
	const row = await getApprovalInstanceRow(instanceId);
	if (row) await syncOutcome(row);
}

/** 补偿：终态回写失败的实例重试（定时任务调用） */
export async function syncFailedApprovalOutcomes(limit = 50): Promise<number> {
	const failed = await db
		.select()
		.from(approvalInstance)
		.where(
			and(
				eq(approvalInstance.status, "finished"),
				or(
					isNull(approvalInstance.outcomeSyncedAt),
					isNotNull(approvalInstance.outcomeSyncError),
				),
			),
		)
		.limit(limit);
	let synced = 0;
	for (const row of failed) {
		await syncOutcome(row);
		synced += 1;
	}
	return synced;
}
