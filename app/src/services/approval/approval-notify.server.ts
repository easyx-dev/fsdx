/**
 * 审批通知：任务指派、抄送、终态结果与超时催办
 *
 * 统一走 notify / notifyMany：站内信必达，邮箱外发按渠道阶梯尽力而为；
 * 通知失败不阻断流程推进（推进已在事务内完成）。
 */

import { INSTANCE_RESULT_LABELS } from "@fsdx/approval/schema";
import { eq } from "drizzle-orm";
import { db } from "#/db/index";
import { approvalInstance } from "#/db/schema";
import { getSigningSecret } from "#/services/api-client/api-client.server";
import {
	deliverNotification,
	deliverNotificationMany,
	notify,
	notifyMany,
} from "#/services/notify/notify.server";
import type { UserRef } from "#/types/user";
import { APPROVAL_SCENES } from "./approval.constants";
import type { EngineOutboxItem } from "./approval-engine.server";
import { sendApprovalWebhook } from "./approval-webhook.server";

function clientUsers(ids: readonly string[]): UserRef[] {
	return ids.map((id) => ({ id, type: "client" }));
}

/**
 * 事务提交后统一外发
 *
 * 站内信已在推进事务内落库，这里只补外部渠道（邮箱等），失败只记入推送模块的投递记录，
 * 因此崩溃时间窗内也不会出现「流程已推进但用户看不到待办」。
 */
export async function flushApprovalOutbox(
	outbox: readonly EngineOutboxItem[],
): Promise<void> {
	for (const item of outbox) {
		try {
			if (item.kind === "task") {
				await deliverNotification({
					user: { id: item.assigneeId, type: "client" },
					title: `待审批：${item.title}`,
					link: item.link,
					scene: APPROVAL_SCENES.TASK_ASSIGNED,
				});
				continue;
			}
			if (item.kind === "cc") {
				await deliverNotificationMany({
					users: clientUsers(item.userIds),
					title: item.title,
					link: item.link,
					scene: APPROVAL_SCENES.CC,
				});
				continue;
			}
			if (item.kind === "externalTask") {
				await dispatchExternalTaskWebhook(item);
				continue;
			}
			await deliverNotificationMany({
				users: clientUsers(item.userIds),
				title: `${item.title}：${INSTANCE_RESULT_LABELS[item.result]}`,
				link: item.link,
				scene: APPROVAL_SCENES.INSTANCE_RESULT,
			});
		} catch {
			// 外发失败不影响流程状态；站内信已落库，推送自身有投递记录
		}
	}
}

/** 单条任务指派通知（转交 / 加签复用） */
export async function notifyApprovalTask(info: {
	taskId: string;
	assigneeId: string;
	title: string;
	link: string;
}): Promise<void> {
	try {
		await notify({
			user: { id: info.assigneeId, type: "client" },
			title: `待审批：${info.title}`,
			link: info.link,
			scene: APPROVAL_SCENES.TASK_ASSIGNED,
		});
	} catch {
		// 通知失败不影响任务生成
	}
}

/** 外部审批人任务：仅走 webhook，不进站内信/待办 */
async function dispatchExternalTaskWebhook(
	item: Extract<EngineOutboxItem, { kind: "externalTask" }>,
): Promise<void> {
	const [instance] = await db
		.select({
			callbackUrl: approvalInstance.callbackUrl,
			callbackClientId: approvalInstance.callbackClientId,
			subjectType: approvalInstance.subjectType,
			subjectId: approvalInstance.subjectId,
			subjectTitle: approvalInstance.subjectTitle,
		})
		.from(approvalInstance)
		.where(eq(approvalInstance.id, item.instanceId))
		.limit(1);
	if (!instance?.callbackUrl) return;
	const secret = await getSigningSecret(instance.callbackClientId);
	await sendApprovalWebhook({
		url: instance.callbackUrl,
		secret,
		payload: {
			event: "task.created",
			eventId: `task:${item.taskId}`,
			occurredAt: new Date().toISOString(),
			instanceId: item.instanceId,
			subjectType: instance.subjectType,
			subjectId: instance.subjectId,
			title: item.title,
			taskId: item.taskId,
			nodeId: item.nodeId,
			externalId: item.externalId,
		},
	});
}

/** 超时催办：一人一条汇总，避免逐个任务轰炸 */
export async function notifyApprovalNudge(
	byAssignee: ReadonlyMap<string, readonly string[]>,
	link: string,
): Promise<void> {
	for (const [assigneeId, titles] of byAssignee) {
		try {
			await notifyMany({
				users: clientUsers([assigneeId]),
				title: `有 ${titles.length} 条审批待办即将到期`,
				content: titles.slice(0, 5).join("\n"),
				link,
				scene: APPROVAL_SCENES.NUDGE,
			});
		} catch {
			// 催办失败不重试：下一轮扫描会再催
		}
	}
}
