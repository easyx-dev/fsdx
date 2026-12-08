/**
 * 推送服务入口：按策略阶梯投递、重试到期投递、测试发送、投递记录查询
 *
 * 业务代码不直接调用本模块（一律经 `services/notify`），例外只有编排层自身与管理端测试发送。
 */
import { randomUUID } from "node:crypto";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "#/db/index";
import { pushDelivery } from "#/db/schema";
import { renderTemplate } from "#/push/push-template";
import { startTrace } from "#/shared-services/external-observability";
import { logger } from "#/shared-services/logger";
import {
	buildSortClause,
	executePaginatedQuery,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import { getRequestId } from "#/shared-services/request-context";
import type { PushRecipient } from "#/types/push";
import type { AdapterChannel } from "./adapters";
import {
	getChannelById,
	getPolicyByCode,
	getTemplateByCode,
	listAllChannels,
	type PushChannelRecord,
	type PushListParams,
} from "./push-config.server";
import {
	type AttemptResult,
	attemptDelivery,
	fireSceneExhausted,
} from "./push-dispatch.server";
import { endpointRecipientLabel } from "./push-render";

export { setPushHooks } from "./push-dispatch.server";

/** 投递入参 */
export interface SendInput {
	/** 策略 code（场景） */
	scene: string;
	/** 接收人：按形态匹配渠道类型，不匹配者静默跳过 */
	recipients: PushRecipient[];
	/** 标题（无模板或模板无标题时使用） */
	title?: string;
	/** 正文（无模板时必填） */
	content?: string;
	/** 正文格式，模板有值时以模板为准 */
	format?: "text" | "markdown" | "html";
	/** 模板变量 */
	variables?: Record<string, string>;
	/** 覆盖策略默认模板 */
	templateCode?: string;
	/** 幂等键：同键重复调用不再投递（单实例先查后插足够） */
	dedupeKey?: string;
	/** 运维事件标识 */
	eventKey?: string;
	/** 逃生口：绕过策略直投指定渠道（验证码等需确定账号的链路） */
	channelCode?: string;
}

/** 投递汇总 */
export interface SendResult {
	batchId: string;
	/** 成功的「渠道 × 接收人」条数 */
	delivered: number;
	/** 失败的「渠道 × 接收人」尝试数（含已排队重试的；阶梯降级后最终成功的接收人也会计入） */
	failed: number;
	/** 最终一条都没送达的接收人数（阶梯全部失败或没有匹配渠道以外的原因） */
	recipientsFailed: number;
	/** 因渠道不匹配 / 策略停用而跳过的接收人数 */
	skipped: number;
}

/** 把渠道行转成适配器入参形态（凭据随行传入，不落记录） */
function toAdapterChannel(row: PushChannelRecord): AdapterChannel {
	return {
		code: row.code,
		name: row.name,
		type: row.type,
		target: row.target,
		secret: row.secret,
		config: row.config,
	};
}

/** 渠道能否承接该接收人：地址类按 kind 匹配，端点类只给自带端点的渠道 */
function channelAccepts(
	channel: PushChannelRecord,
	recipient: PushRecipient,
): boolean {
	if (recipient.kind === "endpoint") {
		return ["dingtalk", "wecom", "feishu", "http"].includes(channel.type);
	}
	return channel.type === recipient.kind;
}

/** 接收人在投递记录里的展示值 */
function recipientLabel(
	recipient: PushRecipient,
	channel: PushChannelRecord,
): string {
	return recipient.kind === "endpoint"
		? endpointRecipientLabel(channel.code)
		: recipient.address;
}

/** 渲染最终标题与正文：有模板用模板，否则用调用方内容 */
async function resolveContent(input: {
	templateCode?: string;
	title?: string;
	content?: string;
	format?: "text" | "markdown" | "html";
	variables?: Record<string, string>;
}): Promise<{
	title?: string;
	content: string;
	format?: "text" | "markdown" | "html";
	templateCode?: string;
}> {
	const template = input.templateCode
		? await getTemplateByCode(input.templateCode)
		: undefined;
	if (!template) {
		return {
			title: input.title,
			content: input.content ?? "",
			format: input.format,
		};
	}

	const rendered = renderTemplate(
		{ title: template.title, content: template.content },
		input.variables ?? {},
	);
	if (rendered.missing.length > 0) {
		// 缺变量不阻断投递（正文少一段比整条发不出去好），但必须留痕以便补模板
		logger.warn(
			{ templateCode: template.code, missing: rendered.missing },
			"推送模板缺少变量，按空值渲染",
		);
	}
	return {
		title: rendered.title,
		content: rendered.content,
		format: template.format,
		templateCode: template.code,
	};
}

/** 建一条待投递记录并立即尝试一次 */
async function enqueueAndAttempt(params: {
	batchId: string;
	scene: string;
	stageIndex: number;
	channel: PushChannelRecord;
	recipient: PushRecipient;
	title?: string;
	content: string;
	format?: "text" | "markdown" | "html";
	templateCode?: string;
	variables?: Record<string, string>;
	dedupeKey?: string;
	eventKey?: string;
}): Promise<AttemptResult> {
	const [row] = await db
		.insert(pushDelivery)
		.values({
			batchId: params.batchId,
			scene: params.scene,
			stageIndex: params.stageIndex,
			dedupeKey: params.dedupeKey ?? null,
			eventKey: params.eventKey ?? null,
			channelId: params.channel.id,
			channelSnapshot: {
				code: params.channel.code,
				name: params.channel.name,
				type: params.channel.type,
			},
			templateCode: params.templateCode ?? null,
			payload: {
				title: params.title,
				content: params.content,
				format: params.format,
				templateCode: params.templateCode,
				variables: params.variables,
			},
			recipient: recipientLabel(params.recipient, params.channel),
			title: params.title ?? null,
			content: params.content,
			requestId: currentRequestId(),
		})
		.returning({ id: pushDelivery.id });

	if (!row) return { executed: false };
	return attemptDelivery(row.id, toAdapterChannel(params.channel));
}

/** 当前请求的链路 id（异步重试时该值已落库，供日志与排障串联） */
function currentRequestId(): string | null {
	return getRequestId() ?? null;
}

/**
 * 按策略阶梯投递
 *
 * 对每个接收人：组内并行、组间降级——某组任一渠道成功即停止降级；
 * 全部组都失败则触发场景耗尽回调（运维告警的入口）。
 */
export async function send(input: SendInput): Promise<SendResult> {
	const batchId = randomUUID();

	if (input.dedupeKey) {
		const [existing] = await db
			.select({ id: pushDelivery.id })
			.from(pushDelivery)
			.where(eq(pushDelivery.dedupeKey, input.dedupeKey))
			.limit(1);
		if (existing) {
			return {
				batchId,
				delivered: 0,
				failed: 0,
				recipientsFailed: 0,
				skipped: input.recipients.length,
			};
		}
	}

	const allChannels = await listAllChannels();
	const byCode = new Map(allChannels.map((c) => [c.code, c]));
	const byId = new Map(allChannels.map((c) => [c.id, c]));

	let stages: { channels: PushChannelRecord[]; label?: string }[] = [];
	let policyTemplateCode: string | undefined;
	if (input.channelCode) {
		const channel = byCode.get(input.channelCode);
		if (!channel || !channel.enabled) {
			logger.warn(
				{ channelCode: input.channelCode, scene: input.scene },
				"指定渠道不可用，投递跳过",
			);
			return {
				batchId,
				delivered: 0,
				failed: 0,
				recipientsFailed: 0,
				skipped: input.recipients.length,
			};
		}
		stages = [{ channels: [channel], label: "指定渠道" }];
	} else {
		const policy = await getPolicyByCode(input.scene);
		if (!policy || !policy.enabled) {
			logger.warn({ scene: input.scene }, "推送场景不存在或已停用，投递跳过");
			return {
				batchId,
				delivered: 0,
				failed: 0,
				recipientsFailed: 0,
				skipped: input.recipients.length,
			};
		}
		policyTemplateCode = policy.templateCode ?? undefined;
		stages = policy.stages.map((stage) => ({
			channels: stage.channelIds
				.map((id) => byId.get(id))
				.filter((c): c is PushChannelRecord => Boolean(c?.enabled)),
			label: stage.label,
		}));
	}

	const templateCode = input.templateCode ?? policyTemplateCode;
	const resolved = await resolveContent({
		templateCode,
		title: input.title,
		content: input.content,
		format: input.format,
		variables: input.variables,
	});

	let delivered = 0;
	let failed = 0;
	let recipientsFailed = 0;
	let skipped = 0;

	// 一次场景投递 = 一条调用链：多渠道路径与多个接收人的外部调用归到同一个 traceId 下，
	// 管理端因此能看见「这次通知到底调了几个外部接口、哪几个失败了」
	const trace = await startTrace({
		source: "push",
		name: "push.send",
		sourceRef: batchId,
		context: {
			scene: input.scene,
			recipients: input.recipients.length,
			stages: stages.length,
		},
	});

	try {
		await trace.run(async () => {
			for (const recipient of input.recipients) {
				let recipientDelivered = false;
				let recipientAttempted = false;

				for (const [stageIndex, stage] of stages.entries()) {
					const candidates = stage.channels.filter((channel) =>
						channelAccepts(channel, recipient),
					);
					if (candidates.length === 0) continue;
					recipientAttempted = true;

					const results = await Promise.all(
						candidates.map((channel) =>
							enqueueAndAttempt({
								batchId,
								scene: input.scene,
								stageIndex,
								channel,
								recipient,
								title: resolved.title,
								content: resolved.content,
								format: resolved.format,
								templateCode: resolved.templateCode,
								variables: input.variables,
								dedupeKey: input.dedupeKey,
								eventKey: input.eventKey,
							}),
						),
					);

					const succeeded = results.filter(
						(r: AttemptResult) => r.status === "success",
					).length;
					delivered += succeeded;
					failed += results.length - succeeded;
					if (succeeded > 0) {
						recipientDelivered = true;
						break;
					}
				}

				if (!recipientAttempted) {
					skipped += 1;
					logger.debug(
						{ scene: input.scene, kind: recipient.kind },
						"接收人没有匹配的渠道，跳过",
					);
					continue;
				}
				if (!recipientDelivered) {
					recipientsFailed += 1;
					fireSceneExhausted({
						scene: input.scene,
						recipient:
							recipient.kind === "endpoint" ? "endpoint" : recipient.address,
					});
				}
			}
		});
	} finally {
		await trace.finish();
	}

	return { batchId, delivered, failed, recipientsFailed, skipped };
}

/** 测试发送：指定渠道直发，仍落投递记录便于追溯 */
export async function sendTest(input: {
	channelId: string;
	address?: string;
	title?: string;
	content: string;
}): Promise<{ ok: boolean; deliveryId?: string; error?: string }> {
	const channel = await getChannelById(input.channelId);
	if (!channel) return { ok: false, error: "渠道不存在" };
	if (!channel.enabled) return { ok: false, error: "渠道已停用，请先启用" };

	const endpoint = ["dingtalk", "wecom", "feishu", "http"].includes(
		channel.type,
	);
	if (!endpoint && !input.address) {
		return { ok: false, error: "该渠道需要填写接收地址" };
	}
	const recipient: PushRecipient = endpoint
		? { kind: "endpoint" }
		: {
				kind: channel.type === "sms" ? "sms" : "email",
				address: input.address ?? "",
			};

	const batchId = randomUUID();
	const [row] = await db
		.insert(pushDelivery)
		.values({
			batchId,
			scene: "test",
			stageIndex: 0,
			channelId: channel.id,
			channelSnapshot: {
				code: channel.code,
				name: channel.name,
				type: channel.type,
			},
			payload: { title: input.title, content: input.content },
			recipient: recipientLabel(recipient, channel),
			title: input.title ?? null,
			content: input.content,
			requestId: currentRequestId(),
		})
		.returning({ id: pushDelivery.id });
	if (!row) return { ok: false, error: "创建投递记录失败" };

	const attempt = await attemptDelivery(row.id, toAdapterChannel(channel));
	return attempt.executed
		? { ok: true, deliveryId: row.id }
		: { ok: false, error: "投递未执行（记录已被处理）", deliveryId: row.id };
}

/** 手动重发：重置次数与状态后立即再投一次 */
export async function resendDelivery(
	id: string,
): Promise<{ ok: boolean; error?: string }> {
	const [row] = await db
		.select()
		.from(pushDelivery)
		.where(eq(pushDelivery.id, id))
		.limit(1);
	if (!row) return { ok: false, error: "投递记录不存在" };
	if (row.status === "sending") return { ok: false, error: "该记录正在投递中" };

	const channel = row.channelId
		? await getChannelById(row.channelId)
		: await getChannelBySnapshotCode(row.channelSnapshot.code);
	if (!channel) return { ok: false, error: "原渠道已删除，无法重发" };

	await db
		.update(pushDelivery)
		.set({
			status: "pending",
			attempts: 0,
			nextRetryAt: null,
			lastError: null,
			errorKind: null,
			updatedAt: new Date(),
		})
		.where(eq(pushDelivery.id, id));

	await attemptDelivery(id, toAdapterChannel(channel));
	return { ok: true };
}

/** 按快照 code 找渠道（渠道行已被清掉时的兜底，仍可重建同 code 渠道后重发） */
async function getChannelBySnapshotCode(
	code: string,
): Promise<PushChannelRecord | undefined> {
	const channels = await listAllChannels();
	return channels.find((c) => c.code === code);
}

/**
 * 重试到期投递（定时任务调用）
 *
 * 渠道已不可用的记录直接转终态——重试一个没有通道的投递只会无限循环。
 */
export async function retryDueDeliveries(
	limit: number,
): Promise<{ processed: number; succeeded: number; dead: number }> {
	const now = new Date();
	const due = await db
		.select()
		.from(pushDelivery)
		.where(
			and(
				inArray(pushDelivery.status, ["pending", "failed"]),
				or(
					isNull(pushDelivery.nextRetryAt),
					lte(pushDelivery.nextRetryAt, now),
				),
			),
		)
		.orderBy(pushDelivery.nextRetryAt)
		.limit(limit);

	let succeeded = 0;
	let dead = 0;
	for (const row of due) {
		const channel = row.channelId
			? await getChannelById(row.channelId)
			: await getChannelBySnapshotCode(row.channelSnapshot.code);
		if (!channel || !channel.enabled) {
			await db
				.update(pushDelivery)
				.set({
					status: "dead",
					errorKind: "config",
					lastError: "渠道不存在或已停用，重试终止",
					nextRetryAt: null,
					updatedAt: new Date(),
				})
				.where(eq(pushDelivery.id, row.id));
			dead += 1;
			continue;
		}
		const attempt = await attemptDelivery(row.id, toAdapterChannel(channel));
		if (attempt.status === "success") succeeded += 1;
		if (attempt.status === "dead") dead += 1;
	}

	return { processed: due.length, succeeded, dead };
}

/** 投递记录列表项 */
export type PushDeliveryRecord = typeof pushDelivery.$inferSelect;

/** 投递记录列表（分页 + 场景 / 状态 / 关键词筛选） */
export async function getDeliveryList(params: PushListParams): Promise<{
	records: PushDeliveryRecord[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const where = and(
		params.scene ? eq(pushDelivery.scene, params.scene) : undefined,
		params.type
			? eq(pushDelivery.status, params.type as PushDeliveryRecord["status"])
			: undefined,
		keyword
			? or(
					sql`${pushDelivery.recipient} ILIKE ${`%${keyword}%`}`,
					sql`${pushDelivery.lastError} ILIKE ${`%${keyword}%`}`,
				)
			: undefined,
	);

	return executePaginatedQuery(
		db
			.select()
			.from(pushDelivery)
			.where(where)
			.orderBy(
				buildSortClause(
					{ createdAt: pushDelivery.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(params.pageSize)
			.offset(paginationOffset(params.page, params.pageSize)),
		db.$count(db.select().from(pushDelivery).where(where)),
		params.page,
		params.pageSize,
	);
}

/** 24 小时统计：成功率、失败数、平均耗时、当前积压 */
export interface DeliveryStats {
	/** 24h 内成功条数 */
	success: number;
	/** 24h 内失败（failed + dead）条数 */
	failed: number;
	/** 24h 内成功投递的平均耗时（毫秒） */
	avgDurationMs: number;
	/** 当前待投递（pending + failed）条数 */
	backlog: number;
}

/** 取投递统计（投递页顶部展示） */
export async function getDeliveryStats(): Promise<DeliveryStats> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const [success, failed, avg, backlog] = await Promise.all([
		db.$count(
			db
				.select()
				.from(pushDelivery)
				.where(
					and(
						eq(pushDelivery.status, "success"),
						gte(pushDelivery.createdAt, since),
					),
				),
		),
		db.$count(
			db
				.select()
				.from(pushDelivery)
				.where(
					and(
						inArray(pushDelivery.status, ["failed", "dead"]),
						gte(pushDelivery.createdAt, since),
					),
				),
		),
		db
			.select({
				avg: sql<number>`COALESCE(AVG(${pushDelivery.durationMs}), 0)::int`,
			})
			.from(pushDelivery)
			.where(
				and(
					eq(pushDelivery.status, "success"),
					gte(pushDelivery.createdAt, since),
				),
			),
		db.$count(
			db
				.select()
				.from(pushDelivery)
				.where(inArray(pushDelivery.status, ["pending", "failed"])),
		),
	]);

	return {
		success,
		failed,
		avgDurationMs: avg[0]?.avg ?? 0,
		backlog,
	};
}

/** 渠道 24h 成功率（渠道列表展示） */
export async function getChannelSuccessRates(): Promise<
	Map<string, number | null>
> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const rows = await db
		.select({
			channelId: pushDelivery.channelId,
			status: pushDelivery.status,
		})
		.from(pushDelivery)
		.where(
			and(
				gte(pushDelivery.createdAt, since),
				inArray(pushDelivery.status, ["success", "failed", "dead"]),
			),
		);

	const tally = new Map<string, { ok: number; total: number }>();
	for (const row of rows) {
		if (!row.channelId) continue;
		const entry = tally.get(row.channelId) ?? { ok: 0, total: 0 };
		entry.total += 1;
		if (row.status === "success") entry.ok += 1;
		tally.set(row.channelId, entry);
	}

	const rates = new Map<string, number | null>();
	for (const [channelId, entry] of tally) {
		rates.set(channelId, entry.total === 0 ? null : entry.ok / entry.total);
	}
	return rates;
}
