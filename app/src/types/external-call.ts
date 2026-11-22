/**
 * 外部调用可观测领域类型：四张表的取值域与策略形态
 *
 * 这些取值同时是数据库 `$type<>()`、指标标签与状态机的唯一来源，
 * 新增取值必须同步：schema 列类型、聚合查询、管理端元数据（constants/external-call-meta.ts）。
 */

/**
 * 可序列化的 JSON 值
 * 用于 jsonb 列与 Server Function 出参：`unknown` 与 `Record<string, unknown>` 都不满足
 * 序列化校验（索引签名里的 unknown 会被判为不可序列化），故在此收敛为递归 JSON 类型
 */
export type ExternalJson =
	| string
	| number
	| boolean
	| null
	| ExternalJson[]
	| { [key: string]: ExternalJson };

/** 外部系统档案分类：仅用于展示与筛选，不影响运行时行为 */
export type ExternalTargetKind = "http" | "webhook" | "ai" | "push" | "custom";

/** 采集级别：控制请求快照与响应体的留存程度 */
export type ExternalCapture = "none" | "meta" | "full";

/** 调用形态 */
export type ExternalCallKind = "http" | "sdk" | "stream" | "internal";

/**
 * 调用状态机
 * running → success | failed | skipped | canceled；failed ⇄ running（重试）；failed/running → dead（终态）
 */
export type ExternalCallStatus =
	| "running"
	| "success"
	| "failed"
	| "dead"
	| "skipped"
	| "canceled";

/** 调用链状态：partial 表示有步骤失败但链路走完 */
export type ExternalTraceStatus = "running" | "success" | "partial" | "failed";

/** 错误归因：决定是否可重试，见 RETRYABLE_ERROR_KINDS */
export type ExternalErrorKind =
	| "auth"
	| "rate_limit"
	| "http_4xx"
	| "http_5xx"
	| "timeout"
	| "network"
	| "parse"
	| "config"
	| "aborted"
	| "unknown";

/** 重放方式：none 不可重试 / handler 业务重放器 / http 请求快照原样重放 */
export type ExternalReplayMode = "none" | "handler" | "http";

/** 尝试发起方式 */
export type ExternalAttemptTrigger = "auto" | "manual";

/** 单次尝试结果：aborted 为执行中断（租约回收、主动取消） */
export type ExternalAttemptStatus = "success" | "failed" | "aborted";

/** 退避策略（存在 external_target.retry_policy 中，缺省取模块常量） */
export interface ExternalRetryPolicy {
	/** 覆盖全局可重试归因集合（只能收窄，不能放宽到非幂等归因） */
	retryableKinds?: ExternalErrorKind[];
	/** 退避基数（秒） */
	baseSeconds?: number;
	/** 退避上限（秒） */
	maxSeconds?: number;
}

/**
 * 解析后的外部系统策略：调用侧只读这一份，缺项已在缓存层补默认值
 * 未登记档案的 system 走默认策略记录（不阻断调用）
 */
export interface ExternalTargetPolicy {
	code: string;
	/** 是否命中已登记档案（false 表示走默认值） */
	registered: boolean;
	timeoutMs: number;
	maxAttempts: number;
	capture: ExternalCapture;
	alertOnFailure: boolean;
	silenceWindowSeconds: number;
	/** 出站注入 W3C traceparent */
	injectTraceparent: boolean;
	/** 出站注入 Idempotency-Key */
	injectIdempotencyKey: boolean;
	retryableKinds: ExternalErrorKind[];
	baseSeconds: number;
	maxSeconds: number;
}

/** 脱敏后的请求快照（落 external_call.request_snapshot） */
export interface ExternalRequestSnapshot {
	method?: string;
	/** 已打码的 URL */
	url?: string;
	headers?: Record<string, string>;
	body?: ExternalJson;
	/** 采集级别，读取时据此判断快照完整性 */
	capture: ExternalCapture;
	/** 原始体积（字节），被截断时能看出差异 */
	rawSize?: number;
}

/** 业务侧重放器入参：由 external_call 的 replay_* 字段还原 */
export interface ExternalReplayContext {
	/** 待重放的调用 id */
	callId: string;
	/** 即将执行的尝试序号（从 1 起） */
	attemptNo: number;
	/** 业务快照键（如 push 的 deliveryId） */
	key?: string;
	/** 业务快照内容 */
	payload?: ExternalJson;
	/** 幂等键，透传给上游或业务幂等判断 */
	idempotencyKey?: string;
	/** 重放来源 */
	trigger: ExternalAttemptTrigger;
}
