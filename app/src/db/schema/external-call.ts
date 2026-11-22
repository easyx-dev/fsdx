/**
 * 外部调用可观测 schema：外部系统档案 + 调用链 + 调用记录 + 尝试记录
 *
 * 三层日志表（trace / call / attempt）均为只增不改的记录性质：不软删，按保留期由清理任务硬删
 * （与 push_delivery 同口径）。external_target 是策略档案而非日志，保留软删除。
 * 三层 ID 分工：trace 串一次业务动作、call 定位可重试单元、attempt 记录每次真正发出的结果。
 */
import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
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
import {
	EXTERNAL_MAX_ATTEMPTS,
	EXTERNAL_TIMEOUT_MS,
} from "#/constants/external-call";
import type {
	ExternalAttemptStatus,
	ExternalAttemptTrigger,
	ExternalCallKind,
	ExternalCallStatus,
	ExternalCapture,
	ExternalErrorKind,
	ExternalJson,
	ExternalReplayMode,
	ExternalRequestSnapshot,
	ExternalRetryPolicy,
	ExternalTargetKind,
	ExternalTraceStatus,
} from "#/types/external-call";
import { pk, softDelete, timestamps } from "./columns";

/** 外部系统档案：一个外部集成的策略（超时 / 重试 / 采集 / 告警），不是调用日志 */
export const externalTarget = pgTable(
	"external_target",
	{
		...pk(),
		/** 稳定标识：调用方以 system 传入，未登记的 system 走默认策略 */
		code: varchar({ length: 100 }).notNull(),
		name: varchar({ length: 100 }).notNull(),
		kind: varchar({ length: 20 }).$type<ExternalTargetKind>().notNull(),
		/** 仅用于管理端识别，不参与请求拼装 */
		baseUrl: varchar("base_url", { length: 500 }),
		timeoutMs: integer("timeout_ms").default(EXTERNAL_TIMEOUT_MS).notNull(),
		maxAttempts: integer("max_attempts")
			.default(EXTERNAL_MAX_ATTEMPTS)
			.notNull(),
		/** 可重试归因与退避参数，缺项回落到模块常量 */
		retryPolicy: jsonb("retry_policy").$type<ExternalRetryPolicy>(),
		capture: varchar({ length: 10 })
			.$type<ExternalCapture>()
			.default("meta")
			.notNull(),
		alertOnFailure: boolean("alert_on_failure").default(true).notNull(),
		silenceWindowSeconds: integer("silence_window_seconds")
			.default(0)
			.notNull(),
		/** 出站注入 W3C traceparent（上游支持时可跨系统串联链路） */
		injectTraceparent: boolean("inject_traceparent").default(false).notNull(),
		/** 出站注入 Idempotency-Key（上游支持幂等键时生效） */
		injectIdempotencyKey: boolean("inject_idempotency_key")
			.default(false)
			.notNull(),
		enabled: boolean().default(true).notNull(),
		/** 预置档案，不可删除 */
		isSystem: boolean("is_system").default(false).notNull(),
		description: text(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		// code 仅未删除行唯一：软删除后允许重新登记同名系统
		uniqueIndex("uq_external_target_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
		index("idx_external_target_kind").on(table.kind),
	],
);

/** 调用链：一次业务动作内的全部外部调用 */
export const externalTrace = pgTable(
	"external_trace",
	{
		...pk(),
		/** W3C trace-id（32 位十六进制），与外部追踪体系对齐；无外部链路时为空 */
		traceKey: varchar("trace_key", { length: 32 }),
		/** 来源模块 code（push / ai / demo …） */
		source: varchar({ length: 50 }).notNull(),
		/** 业务引用（如 push 的 batchId、demo 的实体 id），供管理端深链回业务 */
		sourceRef: varchar("source_ref", { length: 200 }),
		/** 动作名，如 push.send */
		name: varchar({ length: 200 }),
		status: varchar({ length: 20 })
			.$type<ExternalTraceStatus>()
			.default("running")
			.notNull(),
		callTotal: integer("call_total").default(0).notNull(),
		callSuccess: integer("call_success").default(0).notNull(),
		callFailed: integer("call_failed").default(0).notNull(),
		durationMs: integer("duration_ms"),
		/** 业务上下文快照（脱敏后 ≤4KB） */
		context: jsonb().$type<ExternalJson>(),
		requestId: varchar("request_id", { length: 100 }),
		operatorId: uuid("operator_id"),
		operatorName: varchar("operator_name", { length: 100 }),
		operatorType: varchar("operator_type", { length: 20 }),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_external_trace_key").on(table.traceKey),
		index("idx_external_trace_created").on(table.createdAt),
		index("idx_external_trace_source").on(table.source, table.createdAt),
		index("idx_external_trace_status").on(table.status, table.createdAt),
		index("idx_external_trace_ref").on(table.sourceRef),
	],
);

/** 调用记录：链内的一个逻辑步骤（可重试单元） */
export const externalCall = pgTable(
	"external_call",
	{
		...pk(),
		traceId: uuid("trace_id").references(() => externalTrace.id, {
			onDelete: "set null",
		}),
		/** 前置依赖步骤（如「取 token」是「推送」的前置），供瀑布图表达先后 */
		parentCallId: uuid("parent_call_id").references(
			(): AnyPgColumn => externalCall.id,
			{ onDelete: "set null" },
		),
		/** 链内顺序号（从 0 起），按执行顺序排列 */
		stepIndex: integer("step_index"),
		/** W3C span-id（16 位十六进制） */
		spanId: varchar("span_id", { length: 16 }),
		parentSpanId: varchar("parent_span_id", { length: 16 }),
		/** 外部系统 code（对应 external_target.code） */
		system: varchar({ length: 100 }).notNull(),
		/** 业务操作码常量（如 chat.completions），禁止拼接动态值 */
		operation: varchar({ length: 100 }).notNull(),
		kind: varchar({ length: 20 })
			.$type<ExternalCallKind>()
			.default("http")
			.notNull(),
		method: varchar({ length: 10 }),
		/** 已打码的请求 URL */
		url: varchar({ length: 2000 }),
		status: varchar({ length: 20 })
			.$type<ExternalCallStatus>()
			.default("running")
			.notNull(),
		attemptCount: integer("attempt_count").default(0).notNull(),
		maxAttempts: integer("max_attempts")
			.default(EXTERNAL_MAX_ATTEMPTS)
			.notNull(),
		nextRetryAt: timestamp("next_retry_at", { withTimezone: true }),
		/** 执行租约到期时刻：running 超时未回写即视为进程中断，由回收任务重置 */
		leaseExpiresAt: timestamp("lease_expires_at", { withTimezone: true }),
		errorKind: varchar("error_kind", { length: 30 }).$type<ExternalErrorKind>(),
		lastError: text("last_error"),
		/** 上游 Retry-After 指定的等待秒数，存在时优先于自家退避 */
		retryAfterSeconds: integer("retry_after_seconds"),
		httpStatus: integer("http_status"),
		durationMs: integer("duration_ms"),
		responseSize: integer("response_size"),
		/** 脱敏后的请求快照，按 capture 级别留存 */
		requestSnapshot: jsonb("request_snapshot").$type<ExternalRequestSnapshot>(),
		responseBody: text("response_body"),
		replayMode: varchar("replay_mode", { length: 10 })
			.$type<ExternalReplayMode>()
			.default("none")
			.notNull(),
		/** 业务快照键（handler 模式的重放器入参） */
		replayKey: varchar("replay_key", { length: 200 }),
		/**
		 * 业务快照内容（handler 模式），脱敏且 ≤8KB
		 * 统一以 `{ payload }` 包裹：Server Function 的序列化校验不接受裸 unknown
		 */
		replayPayload: jsonb("replay_payload").$type<ExternalJson>(),
		idempotencyKey: varchar("idempotency_key", { length: 200 }),
		requestId: varchar("request_id", { length: 100 }),
		operatorId: uuid("operator_id"),
		operatorName: varchar("operator_name", { length: 100 }),
		operatorType: varchar("operator_type", { length: 20 }),
		startedAt: timestamp("started_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		index("idx_external_call_trace").on(table.traceId, table.stepIndex),
		index("idx_external_call_system").on(table.system, table.createdAt),
		index("idx_external_call_created").on(table.createdAt),
		index("idx_external_call_retry").on(table.status, table.nextRetryAt),
		index("idx_external_call_error").on(table.errorKind, table.createdAt),
	],
);

/** 尝试记录：每次真正发出的调用（含手动重试），保留失败时序与操作人 */
export const externalCallAttempt = pgTable(
	"external_call_attempt",
	{
		...pk(),
		callId: uuid("call_id")
			.references(() => externalCall.id, { onDelete: "cascade" })
			.notNull(),
		attemptNo: integer("attempt_no").notNull(),
		trigger: varchar({ length: 10 })
			.$type<ExternalAttemptTrigger>()
			.default("auto")
			.notNull(),
		status: varchar({ length: 20 })
			.$type<ExternalAttemptStatus>()
			.default("failed")
			.notNull(),
		durationMs: integer("duration_ms"),
		httpStatus: integer("http_status"),
		errorKind: varchar("error_kind", { length: 30 }).$type<ExternalErrorKind>(),
		error: text(),
		responseBody: text("response_body"),
		/** 手动重试时记录操作人 */
		operatorId: uuid("operator_id"),
		operatorName: varchar("operator_name", { length: 100 }),
		startedAt: timestamp("started_at", { withTimezone: true }),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		index("idx_external_attempt_call").on(table.callId, table.attemptNo),
	],
);
