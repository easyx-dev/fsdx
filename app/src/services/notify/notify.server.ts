/**
 * 用户通知编排：写站内信（必达）+ 按场景外发
 *
 * 站内信不进渠道链——它不是「可能失败的传输」而是「必须留下的记录」，
 * 因此顺序固定：先落站内信，再尽力外发；外发失败不影响站内信已送达。
 *
 * 外发地址取用户档案邮箱（admin_user.email / client_user.email），不额外维护地址簿：
 * 同一个邮箱再存一份只会漂移，而账号表本来就没有手机号字段。
 */
import type { MessageCategory } from "#/db/schema";
import { getAdminUser } from "#/services/admin-user/admin-user.server";
import { getClientUser } from "#/services/client-user/client-user.server";
import { writeInbox, writeInboxBatch } from "#/services/message/message.server";
import { PUSH_SCENES } from "#/services/push/push.constants";
import { send } from "#/services/push/push.server";
import { logger } from "#/shared-services/logger";
import type { PushRecipient } from "#/types/push";
import type { UserRef } from "#/types/user";

/** 用户通知入参 */
export interface NotifyInput {
	/** 接收用户 */
	user: UserRef;
	title: string;
	content?: string;
	/** 站内信里的跳转链接 */
	link?: string;
	/** 站内信类别，默认 notification */
	category?: MessageCategory;
	/** 推送场景，默认 notification-default */
	scene?: string;
	/** 模板变量（使用模板时传入） */
	variables?: Record<string, string>;
}

/** 用户通知结果 */
export interface NotifyResult {
	inboxId: string;
	/** 成功投递的「渠道」条数 */
	delivered: number;
	/** 最终未送达的接收人数（阶梯全部失败） */
	failed: number;
	/** 无可用邮箱时跳过外发（站内信仍已送达） */
	skipped: number;
}

/** 批量用户通知入参 */
export interface NotifyManyInput {
	users: UserRef[];
	title: string;
	content?: string;
	link?: string;
	category?: MessageCategory;
	scene?: string;
	variables?: Record<string, string>;
}

/** 取用户档案邮箱；账号不存在或已删除返回 undefined */
async function resolveUserEmail(user: UserRef): Promise<string | undefined> {
	const record =
		user.type === "admin"
			? await getAdminUser(user.id)
			: await getClientUser(user.id);
	return record?.email || undefined;
}

/** 单用户通知：落站内信 + 外发 */
export async function notify(input: NotifyInput): Promise<NotifyResult> {
	const inboxId = await writeInbox({
		user: input.user,
		title: input.title,
		content: input.content,
		link: input.link,
		category: input.category ?? "notification",
	});

	const email = await resolveUserEmail(input.user);
	if (!email) {
		logger.debug(
			{ userType: input.user.type },
			"用户无可用邮箱，跳过外发（站内信已落库）",
		);
		return { inboxId, delivered: 0, failed: 0, skipped: 1 };
	}

	const result = await send({
		scene: input.scene ?? PUSH_SCENES.notificationDefault,
		recipients: [{ kind: "email", address: email }],
		title: input.title,
		content: input.content ?? "",
		variables: input.variables,
	});
	return {
		inboxId,
		delivered: result.delivered,
		failed: result.recipientsFailed,
		skipped: result.skipped,
	};
}

/**
 * 仅渠道外发（站内信已由调用方在事务内写入，这里只管邮箱等外部渠道）
 *
 * 审批等「站内信必须与业务状态同事务」的场景用此入口：先把站内信写进业务事务，
 * 提交后再单独外发，避免外发失败回滚已落库的业务单据。
 */
export async function deliverNotification(input: NotifyInput): Promise<{
	delivered: number;
	failed: number;
	skipped: number;
}> {
	const email = await resolveUserEmail(input.user);
	if (!email) return { delivered: 0, failed: 0, skipped: 1 };
	const result = await send({
		scene: input.scene ?? PUSH_SCENES.notificationDefault,
		recipients: [{ kind: "email", address: email }],
		title: input.title,
		content: input.content ?? "",
		variables: input.variables,
	});
	return {
		delivered: result.delivered,
		failed: result.recipientsFailed,
		skipped: result.skipped,
	};
}

/** 批量仅外发：一次策略解析、一个批次 */
export async function deliverNotificationMany(input: NotifyManyInput): Promise<{
	delivered: number;
	failed: number;
	skipped: number;
}> {
	const emails = await Promise.all(input.users.map(resolveUserEmail));
	const recipients: PushRecipient[] = emails
		.filter((email): email is string => Boolean(email))
		.map((address) => ({ kind: "email", address }));
	if (recipients.length === 0) {
		return { delivered: 0, failed: 0, skipped: input.users.length };
	}
	const result = await send({
		scene: input.scene ?? PUSH_SCENES.notificationDefault,
		recipients,
		title: input.title,
		content: input.content ?? "",
		variables: input.variables,
	});
	return {
		delivered: result.delivered,
		failed: result.recipientsFailed,
		skipped: result.skipped,
	};
}

/**
 * 批量用户通知：落多条站内信 + 一次外发
 *
 * 外发共用一次 `send`（一次策略解析、一个批次），避免逐个用户重复解析策略。
 */
export async function notifyMany(input: NotifyManyInput): Promise<{
	inbox: number;
	delivered: number;
	failed: number;
	skipped: number;
}> {
	const category = input.category ?? "notification";
	const inbox = await writeInboxBatch(
		input.users.map((user) => ({
			user,
			title: input.title,
			content: input.content,
			link: input.link,
			category,
		})),
	);

	const emails = await Promise.all(input.users.map(resolveUserEmail));
	const recipients: PushRecipient[] = emails
		.filter((email): email is string => Boolean(email))
		.map((address) => ({ kind: "email", address }));

	if (recipients.length === 0) {
		return { inbox, delivered: 0, failed: 0, skipped: input.users.length };
	}

	const result = await send({
		scene: input.scene ?? PUSH_SCENES.notificationDefault,
		recipients,
		title: input.title,
		content: input.content ?? "",
		variables: input.variables,
	});
	return {
		inbox,
		delivered: result.delivered,
		failed: result.recipientsFailed,
		skipped: result.skipped + (input.users.length - recipients.length),
	};
}
