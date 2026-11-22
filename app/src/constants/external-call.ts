/**
 * 外部调用可观测运行期常量：默认策略、截断上限、保留期、重试与批量参数
 *
 * 单一来源：schema 列默认值、采集层默认值、重试引擎与清理任务全部引用这里，
 * 避免「常量与列默认值各写一份」导致的漂移（push_delivery.max_attempts 的既有隐患）。
 */
import type {
	ExternalErrorKind,
	ExternalTargetPolicy,
} from "#/types/external-call";

/** 默认调用超时（毫秒） */
export const EXTERNAL_TIMEOUT_MS = 10_000;

/** 默认最大尝试次数（含首次） */
export const EXTERNAL_MAX_ATTEMPTS = 3;

/** 退避基数（秒） */
export const EXTERNAL_RETRY_BASE_SECONDS = 60;

/** 退避上限（秒） */
export const EXTERNAL_RETRY_MAX_SECONDS = 1800;

/** 可重试归因：限流与瞬时故障才重试，鉴权 / 参数 / 解析类重试无意义 */
export const RETRYABLE_ERROR_KINDS: ExternalErrorKind[] = [
	"timeout",
	"network",
	"http_5xx",
	"rate_limit",
];

/** 响应体与错误信息截断上限（字符） */
export const EXTERNAL_TRUNCATE_LIMIT = 2000;

/** 请求快照截断上限（字节序列化后） */
export const EXTERNAL_SNAPSHOT_LIMIT = 4096;

/** 重放载荷截断上限（字节序列化后） */
export const EXTERNAL_REPLAY_PAYLOAD_LIMIT = 8192;

/** 调用记录与尝试记录的保留天数 */
export const EXTERNAL_RETENTION_DAYS = 90;

/** 自动重试单批上限 */
export const EXTERNAL_RETRY_BATCH_LIMIT = 50;

/** 执行租约（秒）：running 超过该时长未回写即视为进程中断，由回收任务重置 */
export const EXTERNAL_LEASE_SECONDS = 300;

/** 缓冲批量写入参数 */
export const EXTERNAL_WRITE_BUFFER = {
	flushIntervalMs: 2000,
	batchSize: 100,
	maxBufferSize: 2000,
} as const;

/** 未登记档案时的默认策略（保证任何 system 都能被记录，不阻断调用） */
export const DEFAULT_EXTERNAL_TARGET_POLICY: ExternalTargetPolicy = {
	code: "",
	registered: false,
	timeoutMs: EXTERNAL_TIMEOUT_MS,
	maxAttempts: EXTERNAL_MAX_ATTEMPTS,
	capture: "meta",
	alertOnFailure: true,
	silenceWindowSeconds: 0,
	injectTraceparent: false,
	injectIdempotencyKey: false,
	retryableKinds: RETRYABLE_ERROR_KINDS,
	baseSeconds: EXTERNAL_RETRY_BASE_SECONDS,
	maxSeconds: EXTERNAL_RETRY_MAX_SECONDS,
};
