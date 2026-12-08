/**
 * 自带观测的出站 HTTP 客户端
 *
 * 调用方只拿业务结果，请求快照、状态码、耗时、错误归因、重试排期全部由这里收口——
 * 「用了这个客户端就自动有过程记录」，避免各模块各自拼装日志与指标。
 *
 * transport 可注入：Demo 调试台与单测用零网络实现走通整条观测链路，
 * 不依赖端口、出网或全局 fetch 打桩。
 */

import { EXTERNAL_TIMEOUT_MS } from "#/constants/external-call";
import {
	classifyStatus,
	parseRetryAfter,
} from "#/shared-services/external-observability/external-call.classify";
import {
	type ExecutorResult,
	type ExternalCallOptions,
	executeAndRecord,
} from "#/shared-services/external-observability/external-call.recorder";
import {
	payloadSize,
	truncateText,
} from "#/shared-services/external-observability/external-call.redact";

/** 实际发出的请求（transport 的输入） */
export interface ObservedHttpRequest {
	method: string;
	url: string;
	headers: Record<string, string>;
	/** 已序列化的请求体（GET 等无体请求为 undefined） */
	body?: string;
	signal?: AbortSignal;
}

/** 传输实现：默认 globalThis.fetch，Demo / 测试可注入 */
export type HttpTransport = (request: ObservedHttpRequest) => Promise<Response>;

/** externalFetch 入参 */
export interface ExternalFetchOptions extends ExternalCallOptions {
	/** 附加请求头（敏感键落库前会自动打码） */
	headers?: Record<string, string>;
	/** 请求体：对象按 JSON 序列化并补 content-type */
	body?: unknown;
	/** 覆盖档案超时 */
	timeoutMs?: number;
	/** 响应解析方式，默认 json（解析失败降级为文本） */
	parse?: "json" | "text" | "none";
}

/** externalFetch 出参：既有业务结果，也带回 callId 便于日志对照 */
export interface ExternalFetchResult<T> {
	/** HTTP 层是否成功（2xx/3xx） */
	ok: boolean;
	status: number;
	headers: Headers;
	/** 按 parse 解析后的数据 */
	data: T | undefined;
	/** 原始文本（便于排障与自定义解析） */
	text: string;
	callId: string;
	durationMs: number;
}

/** 默认传输：使用全局 fetch（Node 18+ 原生实现） */
export const defaultHttpTransport: HttpTransport = (request) =>
	fetch(request.url, {
		method: request.method,
		headers: request.headers,
		body: request.body,
		signal: request.signal,
	});

/** 组装请求头：业务头 + 链路透传头（按档案开关） */
function buildHeaders(
	options: ExternalFetchOptions,
	ctx: { traceparent?: string; idempotencyKey?: string },
): Record<string, string> {
	const headers: Record<string, string> = { ...options.headers };
	if (options.body !== undefined && typeof options.body !== "string") {
		headers["content-type"] ??= "application/json";
	}
	if (ctx.traceparent && options.headers?.traceparent === undefined) {
		headers.traceparent = ctx.traceparent;
	}
	if (ctx.idempotencyKey && headers["Idempotency-Key"] === undefined) {
		headers["Idempotency-Key"] = ctx.idempotencyKey;
	}
	return headers;
}

/** 把超时与外部取消信号合并为一个 signal */
function withTimeout(timeoutMs: number, outer?: AbortSignal): AbortSignal {
	const timeout = AbortSignal.timeout(timeoutMs);
	if (!outer) return timeout;
	return AbortSignal.any([timeout, outer]);
}

/** 序列化请求体：对象转 JSON，字符串原样 */
function serializeBody(body: unknown): string | undefined {
	if (body === undefined || body === null) return undefined;
	if (typeof body === "string") return body;
	return JSON.stringify(body);
}

/** 按 parse 解析响应文本 */
async function parseBody<T>(
	response: Response,
	parse: ExternalFetchOptions["parse"],
): Promise<{ data: T | undefined; text: string }> {
	const text = await response.text().catch(() => "");
	if (parse === "none") return { data: undefined, text: "" };
	if (parse === "text") return { data: text as unknown as T, text };
	try {
		return { data: JSON.parse(text) as T, text };
	} catch {
		return { data: undefined, text };
	}
}

/**
 * 发起一次带观测的外部 HTTP 调用
 *
 * 非 2xx 不算异常抛出（业务常需读错误体），但会被记为失败并按策略排入重试；
 * 网络与超时错误照常抛出，交由调用方决定是否继续。
 */
export async function externalFetch<T = unknown>(
	options: ExternalFetchOptions,
	config: { transport?: HttpTransport; signal?: AbortSignal } = {},
): Promise<ExternalFetchResult<T>> {
	const transport = config.transport ?? defaultHttpTransport;
	const method = (options.method ?? "GET").toUpperCase();
	const body = serializeBody(options.body);
	// 对外接口用 headers（更贴近 HTTP 语义），采集层统一读 requestHeaders：此处收口一次
	const callOptions: ExternalCallOptions = {
		...options,
		requestHeaders: options.requestHeaders ?? options.headers,
	};

	const outcome = await executeAndRecord<ExternalFetchResult<T>>(
		callOptions,
		async (ctx) => {
			const timeoutMs = options.timeoutMs ?? ctx.policy.timeoutMs;
			const request: ObservedHttpRequest = {
				method,
				url: options.url ?? "",
				headers: buildHeaders(callOptions, {
					traceparent: ctx.policy.injectTraceparent
						? ctx.traceparent
						: undefined,
					idempotencyKey: ctx.policy.injectIdempotencyKey
						? ctx.idempotencyKey
						: undefined,
				}),
				body,
				signal: withTimeout(timeoutMs || EXTERNAL_TIMEOUT_MS, config.signal),
			};
			const startedAt = Date.now();
			const response = await transport(request);
			const { data, text } = await parseBody<T>(response, options.parse);
			const result: ExternalFetchResult<T> = {
				ok: response.ok,
				status: response.status,
				headers: response.headers,
				data,
				text,
				callId: ctx.callId,
				durationMs: Date.now() - startedAt,
			};
			return {
				result,
				httpStatus: response.status,
				responseBody: truncateText(text),
				responseSize: payloadSize(text),
			};
		},
		(executed: ExecutorResult<ExternalFetchResult<T>>) => {
			const response = executed.result;
			if (response.ok) return { ok: true };
			const retryAfterSeconds = parseRetryAfter(
				response.headers.get("retry-after"),
			);
			return {
				ok: false,
				errorKind: classifyStatus(response.status),
				error: `HTTP ${response.status}${response.text ? `: ${truncateText(response.text, 300)}` : ""}`,
				retryAfterSeconds,
			};
		},
	);
	return outcome;
}
