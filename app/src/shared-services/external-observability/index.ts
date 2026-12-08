/**
 * 外部调用可观测服务：采集（链路 / 调用 / 尝试）+ 落库 + 指标 + 重试引擎
 *
 * 对外只暴露这一层入口，调用方无需感知四张表与缓冲写入细节：
 * - 正常调用：`externalFetch`（自带观测）或 `runExternalCall`（包裹任意异步体）
 * - 多步业务动作：`startTrace` → `scope.call` / `scope.skip` → `scope.finish`
 * - 已有结果：`recordExternalCall`；流式：`observeExternalStream`
 * - 重试：`registerReplayHandler` 注册业务重放器，`retryExternalCall` / `retryDueExternalCalls` 执行
 *
 * 边界：本模块只依赖 lib / db / 其它 shared-services，绝不引用 services（重放器由宿主注入）。
 */
export {
	enqueueExternalCallWrite,
	flushExternalCalls,
	shutdownExternalCallWriter,
} from "./external-call.batch";
export {
	getExternalTargetPolicy,
	invalidateExternalTargetPolicy,
	listEnabledTargetCodes,
} from "./external-call.cache";
export {
	classifyError,
	classifyStatus,
	computeBackoffSeconds,
	isAbortError,
	isRetryable,
	isRetryableStatus,
	parseRetryAfter,
} from "./external-call.classify";
export {
	formatTraceparent,
	getExternalCallContext,
	newSpanId,
	newTraceKey,
	runWithExternalCallContext,
} from "./external-call.context";
export type {
	CallContext,
	ExternalCallOptions,
	ExternalTraceScope,
	RecordExternalCallInput,
	StartTraceInput,
} from "./external-call.recorder";
export {
	recordExternalCall,
	recordExternalCallAsync,
	runExternalCall,
	startTrace,
} from "./external-call.recorder";
export {
	REDACTED_MASK,
	redactHeaders,
	redactUrl,
	redactValue,
	truncateText,
} from "./external-call.redact";
export type {
	ExternalCallHooks,
	ExternalReplayHandler,
	RetryPrecheck,
	RetryResult,
} from "./external-call.replay";
export {
	hasReplayHandler,
	precheckRetry,
	registerReplayHandler,
	resetReplayHandlers,
	retryExternalCall,
	retryTraceFailures,
	setExternalCallHooks,
} from "./external-call.replay";
export {
	cleanupExternalCalls,
	closeStaleTraces,
	reclaimStuckCalls,
	retryDueExternalCalls,
} from "./external-call.replay-tasks.server";
export { ensureExternalTargetPresets } from "./external-call.seed";
export { observeExternalStream } from "./external-call.stream.server";
export type {
	ExternalFetchOptions,
	ExternalFetchResult,
	HttpTransport,
	ObservedHttpRequest,
} from "./http-client.server";
export {
	defaultHttpTransport,
	externalFetch,
} from "./http-client.server";
