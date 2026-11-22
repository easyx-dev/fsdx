/**
 * 外部调用展示元数据：状态 / 归因 / 形态 / 采集级别的中文名与语义色调
 *
 * 供列表、详情抽屉、链路瀑布与分析页共用——这些映射一旦分散，同一个
 * `http_5xx` 在不同页面就会出现不同颜色与措辞。
 */
import type { StatusTone } from "@fsdx/ui-spa/table";
import type {
	ExternalAttemptStatus,
	ExternalCallKind,
	ExternalCallStatus,
	ExternalCapture,
	ExternalErrorKind,
	ExternalReplayMode,
	ExternalTraceStatus,
} from "#/types/external-call";

/** 调用状态展示配置 */
export const CALL_STATUS_META: Record<
	ExternalCallStatus,
	{ label: string; tone: StatusTone }
> = {
	running: { label: "执行中", tone: "info" },
	success: { label: "成功", tone: "success" },
	failed: { label: "待重试", tone: "warning" },
	dead: { label: "已终结", tone: "danger" },
	skipped: { label: "已跳过", tone: "neutral" },
	canceled: { label: "已取消", tone: "neutral" },
};

/** 链路状态展示配置 */
export const TRACE_STATUS_META: Record<
	ExternalTraceStatus,
	{ label: string; tone: StatusTone }
> = {
	running: { label: "执行中", tone: "info" },
	success: { label: "全部成功", tone: "success" },
	partial: { label: "部分失败", tone: "warning" },
	failed: { label: "链路失败", tone: "danger" },
};

/** 错误归因展示配置 */
export const ERROR_KIND_META: Record<
	ExternalErrorKind,
	{ label: string; tone: StatusTone; hint: string }
> = {
	auth: { label: "鉴权失败", tone: "danger", hint: "401 / 403，检查凭据" },
	rate_limit: {
		label: "限流",
		tone: "warning",
		hint: "429，按 Retry-After 退避",
	},
	http_4xx: {
		label: "请求错误",
		tone: "danger",
		hint: "其它 4xx，参数或路径问题",
	},
	http_5xx: { label: "上游故障", tone: "danger", hint: "5xx，可重试" },
	timeout: { label: "超时", tone: "warning", hint: "超过档案设置的超时时间" },
	network: {
		label: "网络错误",
		tone: "warning",
		hint: "连接被拒 / 域名解析失败等",
	},
	parse: { label: "响应解析失败", tone: "danger", hint: "响应体不是预期结构" },
	config: {
		label: "配置错误",
		tone: "danger",
		hint: "渠道 / 厂商 / 目标配置缺失",
	},
	aborted: {
		label: "已取消",
		tone: "neutral",
		hint: "调用方主动取消，不计失败率",
	},
	unknown: { label: "未知", tone: "neutral", hint: "未归类错误" },
};

/** 调用形态展示配置 */
export const CALL_KIND_LABELS: Record<ExternalCallKind, string> = {
	http: "HTTP",
	sdk: "SDK",
	stream: "流式",
	internal: "内部",
};

/** 采集级别展示配置 */
export const CAPTURE_META: Record<
	ExternalCapture,
	{ label: string; hint: string }
> = {
	none: { label: "仅元数据", hint: "不留存请求与响应体（失败时自动升为摘要）" },
	meta: { label: "摘要", hint: "留存脱敏后的请求概要" },
	full: { label: "全量快照", hint: "留存脱敏后的完整请求体" },
};

/** 重放方式展示配置 */
export const REPLAY_MODE_META: Record<
	ExternalReplayMode,
	{ label: string; hint: string }
> = {
	none: { label: "不可重试", hint: "会产生副作用或费用" },
	handler: { label: "业务重放", hint: "由该外部系统注册的重放器执行" },
	http: { label: "快照重放", hint: "按脱敏保存的请求原样重发（仅幂等只读）" },
};

/** 尝试结果展示配置 */
export const ATTEMPT_STATUS_META: Record<
	ExternalAttemptStatus,
	{ label: string; tone: StatusTone }
> = {
	success: { label: "成功", tone: "success" },
	failed: { label: "失败", tone: "danger" },
	aborted: { label: "中断", tone: "neutral" },
};

/** 状态筛选下拉项 */
export const CALL_STATUS_OPTIONS = Object.entries(CALL_STATUS_META).map(
	([value, meta]) => ({ value, label: meta.label }),
);

/** 归因筛选下拉项 */
export const ERROR_KIND_OPTIONS = Object.entries(ERROR_KIND_META).map(
	([value, meta]) => ({ value, label: meta.label }),
);

/** 采集级别下拉项 */
export const CAPTURE_OPTIONS = Object.entries(CAPTURE_META).map(
	([value, meta]) => ({ value, label: meta.label }),
);

/** 外部系统分类下拉项 */
export const TARGET_KIND_OPTIONS = [
	{ value: "http", label: "HTTP 接口" },
	{ value: "webhook", label: "Webhook" },
	{ value: "ai", label: "AI 厂商" },
	{ value: "push", label: "推送渠道" },
	{ value: "custom", label: "自定义" },
];

/** 按状态取展示配置（未知值兜底为中性展示） */
export function callStatusMeta(status: string): {
	label: string;
	tone: StatusTone;
} {
	return (
		CALL_STATUS_META[status as ExternalCallStatus] ?? {
			label: status,
			tone: "neutral" as StatusTone,
		}
	);
}

/** 按归因取展示配置（未知值兜底） */
export function errorKindMeta(kind: string | null | undefined) {
	if (!kind) return undefined;
	return ERROR_KIND_META[kind as ExternalErrorKind] ?? ERROR_KIND_META.unknown;
}

/** 按链路状态取展示配置 */
export function traceStatusMeta(status: string) {
	return (
		TRACE_STATUS_META[status as ExternalTraceStatus] ??
		TRACE_STATUS_META.running
	);
}
