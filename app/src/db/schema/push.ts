/**
 * 推送 schema：渠道 + 策略 + 模板 + 投递记录
 *
 * 渠道承载「怎么发出去」（凭据与协议），策略承载「发给谁、走哪条链、失败怎么办」，
 * 两者单向引用——策略持有渠道 id 列表，渠道不感知策略。
 * 投递记录为日志性质，不软删，由清理任务硬删终态记录。
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import type {
	ChannelSnapshot,
	DeliveryStatus,
	PolicyStage,
	PushChannelConfig,
	PushChannelSecret,
	PushChannelType,
	PushErrorKind,
	PushPayload,
	TemplateFormat,
} from "#/types/push";
import { pk, softDelete, timestamps } from "./columns";

/** 推送渠道：管理员配置、可复用的传输通道 */
export const pushChannel = pgTable(
	"push_channel",
	{
		...pk(),
		/** 稳定标识，代码引用用；预置渠道固定 default-email / default-sms */
		code: varchar({ length: 50 }).notNull(),
		name: varchar({ length: 100 }).notNull(),
		type: varchar({ length: 20 }).$type<PushChannelType>().notNull(),
		enabled: boolean().default(true).notNull(),
		/** 预置渠道，不可删除 */
		isSystem: boolean("is_system").default(false).notNull(),
		/** 机器人 / HTTP 的目标 URL；邮件与短信为空 */
		target: varchar({ length: 1000 }),
		/** 凭据 JSON（明文，见 docs/push-system.md DR-1），按渠道类型取用 */
		secret: text().$type<PushChannelSecret>(),
		config: jsonb().$type<PushChannelConfig>().notNull(),
		description: text(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		// 软删除后允许同 code 重建，唯一性只约束未删除行
		uniqueIndex("uq_push_channel_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);

/** 推送策略：业务场景 → 有序渠道阶梯 + 失败处置规则 */
export const pushPolicy = pgTable(
	"push_policy",
	{
		...pk(),
		/** 场景标识，调用方以它为入参 */
		code: varchar({ length: 50 }).notNull(),
		name: varchar({ length: 100 }).notNull(),
		/** 渠道组序列：组内并行、组间降级，数组顺序即降级顺序 */
		stages: jsonb().$type<PolicyStage[]>().default([]).notNull(),
		/** 场景默认模板 code，可空 */
		templateCode: varchar("template_code", { length: 50 }),
		/** 渠道投递失败是否触发运维通知；ops-default 策略强制关闭以免递归 */
		alertOnFailure: boolean("alert_on_failure").default(true).notNull(),
		/** 静默窗口秒数，0 表示不抑制 */
		silenceWindowSeconds: integer("silence_window_seconds")
			.default(0)
			.notNull(),
		enabled: boolean().default(true).notNull(),
		/** 预置策略，不可删除 */
		isSystem: boolean("is_system").default(false).notNull(),
		description: text(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		uniqueIndex("uq_push_policy_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);

/** 推送模板：本地内容模板，支持 {{var}} 占位符 */
export const pushTemplate = pgTable(
	"push_template",
	{
		...pk(),
		code: varchar({ length: 50 }).notNull(),
		name: varchar({ length: 100 }).notNull(),
		/** 限定适用渠道类型，可空表示通用 */
		channelType: varchar("channel_type", {
			length: 20,
		}).$type<PushChannelType>(),
		format: varchar({ length: 20 })
			.$type<TemplateFormat>()
			.default("text")
			.notNull(),
		title: varchar({ length: 300 }),
		content: text().notNull(),
		/** 声明的占位符清单，用于表单提示与渲染校验 */
		variables: jsonb().$type<string[]>().default([]).notNull(),
		enabled: boolean().default(true).notNull(),
		/** 预置模板，不可删除但可编辑 */
		isSystem: boolean("is_system").default(false).notNull(),
		description: text(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		uniqueIndex("uq_push_template_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);

/** 推送投递记录：一次「某渠道 × 某接收地址」的投递尝试 */
export const pushDelivery = pgTable(
	"push_delivery",
	{
		...pk(),
		/** 一次触发产生的全部投递共享，详情页按批次展示链路 */
		batchId: uuid("batch_id").notNull(),
		/** 策略 code */
		scene: varchar({ length: 50 }).notNull(),
		/** 归属的渠道组序号（从 0 开始），用于还原组间降级顺序 */
		stageIndex: integer("stage_index"),
		/** 幂等键：同键重复调用只投递一次（单实例下先查后插足够） */
		dedupeKey: varchar("dedupe_key", { length: 200 }),
		/** 运维事件标识，普通投递为空 */
		eventKey: varchar("event_key", { length: 100 }),
		channelId: uuid("channel_id").references(() => pushChannel.id, {
			onDelete: "set null",
		}),
		/** 渠道快照，不含凭据；渠道删除后仍可溯源 */
		channelSnapshot: jsonb("channel_snapshot")
			.$type<ChannelSnapshot>()
			.notNull(),
		templateCode: varchar("template_code", { length: 50 }),
		/** 待投递内容快照，重试时据此重建请求（不含凭据） */
		payload: jsonb().$type<PushPayload>(),
		/** 接收地址（地址类渠道）或 channel:{code}（端点类渠道） */
		recipient: varchar({ length: 500 }).notNull(),
		title: varchar({ length: 300 }),
		content: text(),
		status: varchar({ length: 20 })
			.$type<DeliveryStatus>()
			.default("pending")
			.notNull(),
		attempts: integer().default(0).notNull(),
		maxAttempts: integer("max_attempts").default(5).notNull(),
		nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
		lastError: text("last_error"),
		errorKind: varchar("error_kind", { length: 30 }).$type<PushErrorKind>(),
		responseStatus: integer("response_status"),
		responseBody: text("response_body"),
		durationMs: integer("duration_ms"),
		/** 来源 HTTP 请求的链路 id，异步重试时据此恢复日志上下文 */
		requestId: varchar("request_id", { length: 100 }),
		...timestamps(),
	},
	(table) => [
		index("idx_push_delivery_retry").on(table.status, table.nextRetryAt),
		index("idx_push_delivery_batch").on(table.batchId),
		index("idx_push_delivery_scene").on(table.scene, table.createdAt),
		index("idx_push_delivery_dedupe").on(table.dedupeKey),
		index("idx_push_delivery_created").on(table.createdAt),
	],
);
