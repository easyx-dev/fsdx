/**
 * 运维通知：告警外发 + 静默聚合 + 站内信兜底
 *
 * 三条硬约束：
 * 1. **永不抛错**——它被 captcha 的 catch 与 sf-error-logger 调用，抛出会被再次捕获并二次触发，形成递归；
 * 2. **防递归**——`ops-default` 策略强制关闭失败告警，运维通知自身失败只记日志与指标；
 * 3. **防风暴**——同一 eventKey 在静默窗口内只投递首条，后续仅累加计数（进程内 Map，零 IO）。
 */

import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import { listAdminRecipientsByPermission } from "#/services/admin-user/admin-user.server";
import { writeInbox } from "#/services/message/message.server";
import { PUSH_OPS, PUSH_SCENES } from "#/services/push/push.constants";
import { send } from "#/services/push/push.server";
import { getPolicyByCode } from "#/services/push/push-config.server";
import { getConfig } from "#/shared-services/config/config.server";
import { logger } from "#/shared-services/logger";
import { notifyOpsTotal } from "#/shared-services/metrics";
import type { PushRecipient } from "#/types/push";

/** 运维通知入参 */
export interface NotifyOpsInput {
	/** 事件标识，用于静默窗口聚合与指标维度 */
	eventKey: string;
	title: string;
	content: string;
}

/** 静默窗口记录：首次投递时间 + 窗口内被抑制的条数 */
interface SilenceEntry {
	firstAt: number;
	suppressed: number;
}

/** 进程内静默窗口（单实例假设；重启丢窗口，至多多发一条明细） */
const silenceWindows = new Map<string, SilenceEntry>();

/** 清空静默窗口（测试用） */
export function resetOpsSilenceWindows(): void {
	silenceWindows.clear();
}

/** 解析运维收件邮箱（系统配置，逗号分隔） */
async function resolveOpsEmails(): Promise<string[]> {
	const raw = await getConfig(PUSH_OPS.RECIPIENTS_CONFIG_KEY);
	return (raw ?? "")
		.split(",")
		.map((value) => value.trim())
		.filter((value) => value.includes("@"));
}

/** 判断是否在静默窗口内；首条返回 false（放行），窗口内后续返回 true */
function isSuppressed(eventKey: string, windowSeconds: number): boolean {
	if (windowSeconds <= 0) return false;
	const now = Date.now();
	const entry = silenceWindows.get(eventKey);
	if (entry && now - entry.firstAt < windowSeconds * 1000) {
		entry.suppressed += 1;
		return true;
	}
	silenceWindows.set(eventKey, { firstAt: now, suppressed: 0 });
	return false;
}

/**
 * 站内信兜底：接收人动态解析（root 与持有 push:ops 的管理员），人员变动自动跟进
 *
 * 单条落库失败只记日志，不影响其余收件人与后续外发。
 */
async function writeOpsInbox(input: NotifyOpsInput): Promise<void> {
	const inboxRecipients = await listAdminRecipientsByPermission(
		ADMIN_PERMISSIONS.PUSH_OPS,
	);
	await Promise.all(
		inboxRecipients.map((admin) =>
			writeInbox({
				user: { type: "admin", id: admin.id },
				title: input.title,
				content: input.content,
				category: "ops",
			}).catch((err: unknown) => {
				logger.error(
					{ error: err instanceof Error ? err.message : String(err) },
					"运维通知站内信落库失败",
				);
			}),
		),
	);
}

/** 组装运维收件人：配置的邮箱 + 恒带一条端点接收人（没配群机器人时被静默跳过） */
async function buildOpsRecipients(): Promise<PushRecipient[]> {
	const emails = await resolveOpsEmails();
	return [
		...emails.map((address) => ({ kind: "email" as const, address })),
		{ kind: "endpoint" as const },
	];
}

/** 外发一条运维通知，并按投递结果埋点；一条都没送达时记 error（仍不外流告警） */
async function dispatchOpsNotice(input: NotifyOpsInput): Promise<void> {
	const recipients = await buildOpsRecipients();

	const result = await send({
		scene: PUSH_SCENES.opsDefault,
		recipients,
		title: input.title,
		content: input.content,
		eventKey: input.eventKey,
		variables: {
			title: input.title,
			content: input.content,
			time: new Date().toISOString(),
		},
	});

	const resultLabel = result.delivered > 0 ? "delivered" : "failed";
	notifyOpsTotal.inc({ event_key: input.eventKey, result: resultLabel });
	if (result.delivered === 0) {
		logger.error(
			{ eventKey: input.eventKey, skipped: result.skipped },
			"运维通知未投递成功（无可用渠道或全部失败），不再递归告警",
		);
	}
}

/**
 * 发一条运维告警
 *
 * 永不抛错：任何失败都只落日志与指标，调用方（错误处理链）不会被二次触发。
 */
export async function notifyOps(input: NotifyOpsInput): Promise<void> {
	try {
		// 静默窗口取策略配置（管理端可调），策略缺失时回落到常量默认值
		const policy = await getPolicyByCode(PUSH_SCENES.opsDefault);
		const windowSeconds =
			policy?.silenceWindowSeconds ?? PUSH_OPS.SILENCE_WINDOW_SECONDS;
		if (isSuppressed(input.eventKey, windowSeconds)) {
			notifyOpsTotal.inc({ event_key: input.eventKey, result: "suppressed" });
			logger.debug({ eventKey: input.eventKey }, "运维通知在静默窗口内被抑制");
			return;
		}

		await writeOpsInbox(input);
		await dispatchOpsNotice(input);
	} catch (err) {
		notifyOpsTotal.inc({ event_key: input.eventKey, result: "failed" });
		logger.error(
			{
				eventKey: input.eventKey,
				error: err instanceof Error ? err.message : String(err),
			},
			"运维通知执行异常（已吞掉，避免递归触发）",
		);
	}
}
