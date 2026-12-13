/**
 * 审批 webhook 出站：外部系统创建实例后的任务/终态回调
 *
 * 统一走 externalFetch（自带观测、超时与重试），签名用凭证的 webhookSecret 做 HMAC-SHA256；
 * 回调失败不影响审批状态——外部系统可用 GET /api/approval/instances/:id 补偿查询。
 */

import { createHmac } from "node:crypto";
import { externalFetch } from "#/shared-services/external-observability";

/** 回调事件 */
export type ApprovalWebhookEvent = "task.created" | "instance.finished";

/** 回调载荷 */
export interface ApprovalWebhookPayload {
	event: ApprovalWebhookEvent;
	/**
	 * 事件幂等键：同一事件重投时保持不变，接入方据此去重
	 * （任务事件用 taskId，终态事件用 实例+结果+轮次）
	 */
	eventId: string;
	occurredAt: string;
	instanceId: string;
	subjectType: string;
	subjectId: string;
	title: string;
	result?: string;
	taskId?: string;
	nodeId?: string;
	externalId?: string;
	/** 终态时带上审批侧最新字段值（外部主体无法被回写业务，靠这里回传） */
	values?: Record<string, unknown>;
}

/** 发送回调 */
export async function sendApprovalWebhook(input: {
	url: string;
	secret: string | null;
	payload: ApprovalWebhookPayload;
}): Promise<void> {
	const body = JSON.stringify(input.payload);
	const headers: Record<string, string> = {
		"content-type": "application/json",
		"x-approval-event": input.payload.event,
		"x-approval-event-id": input.payload.eventId,
	};
	if (input.secret) {
		const signature = createHmac("sha256", input.secret)
			.update(body)
			.digest("hex");
		headers["x-approval-signature"] = `sha256=${signature}`;
	}
	try {
		await externalFetch({
			url: input.url,
			method: "POST",
			headers,
			body,
			system: "approval-webhook",
			operation: "dispatch",
			replay: { mode: "http" },
			parse: "none",
		});
	} catch {
		// 出站失败已在外部调用记录中留痕；审批状态不回滚
	}
}
