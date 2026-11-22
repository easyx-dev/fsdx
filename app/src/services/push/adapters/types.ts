/**
 * 适配器契约：把一条投递翻成一次外部调用
 *
 * 适配器只做一件事——发出去，并返回结构化结果；不写数据库、不打指标、不决定重试。
 * 失败归因（errorKind）在此判定，因为它比 dispatch 层更了解对方的错误语义。
 */
import type {
	PushChannelConfig,
	PushChannelSecret,
	PushChannelType,
	PushErrorKind,
	PushRecipient,
} from "#/types/push";

/** 适配器拿到的渠道快照（含凭据，仅本次调用内使用） */
export interface AdapterChannel {
	code: string;
	name: string;
	type: PushChannelType;
	/** 端点类渠道的目标 URL */
	target: string | null;
	secret: PushChannelSecret | null;
	config: PushChannelConfig;
}

/** 一次投递的入参 */
export interface AdapterInput {
	channel: AdapterChannel;
	recipient: PushRecipient;
	title?: string;
	content: string;
	format?: "text" | "markdown" | "html";
	/** 短信模板 code（渠道内），短信渠道必填 */
	templateCode?: string;
	/** 模板变量（短信按模板声明的顺序取值） */
	variables?: Record<string, string>;
}

/** 结构化投递结果 */
export interface AdapterResult {
	ok: boolean;
	/** 失败归因，决定是否可重试 */
	errorKind?: PushErrorKind;
	httpStatus?: number;
	error?: string;
	/** 截断后的响应体摘要（排障用） */
	responseBody?: string;
}

/** 响应体保留长度上限：只留排障够用的头部，避免把大响应写进记录 */
const RESPONSE_BODY_LIMIT = 2000;

/** 截断响应体 */
export function truncateResponseBody(
	body: string | undefined,
): string | undefined {
	if (!body) return undefined;
	return body.length > RESPONSE_BODY_LIMIT
		? `${body.slice(0, RESPONSE_BODY_LIMIT)}…(truncated)`
		: body;
}

/** 按 HTTP 状态归类失败原因 */
export function errorKindFromStatus(status: number): PushErrorKind {
	if (status === 401 || status === 403) return "auth";
	if (status >= 500) return "http_5xx";
	if (status >= 400) return "http_4xx";
	return "unknown";
}

/** 归一化异常为「可读信息 + 归因」 */
export function classifyError(err: unknown): AdapterResult {
	const message = err instanceof Error ? err.message : String(err);
	const code = (err as { code?: string }).code ?? "";
	const kind: PushErrorKind =
		code === "ETIMEDOUT" || /timeout|timed out/i.test(message)
			? "timeout"
			: code === "ECONNREFUSED" ||
					code === "ENOTFOUND" ||
					code === "ECONNRESET" ||
					/econn|enotfound|socket hang up/i.test(message)
				? "network"
				: "unknown";
	return { ok: false, errorKind: kind, error: message };
}
