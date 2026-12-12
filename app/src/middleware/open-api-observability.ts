/**
 * 开放 API 观测：入站请求开一条调用链（source = open-api），并延续上游 traceparent 身份
 *
 * 链路内所有出站调用（webhook 等）自动挂到同一条链上，管理端「调用链」可按 trace-id 回溯；
 * 响应信封与响应头回写同一 trace-id，调用方据此对照排障。
 */

import { createMiddleware } from "@tanstack/react-start";
import {
	getRequest,
	getRequestHeader,
	getRequestIP,
} from "@tanstack/react-start/server";
import type { ClientType } from "#/db/schema";
import { newTraceKey } from "#/shared-services/external-observability/external-call.context";
import { startTrace } from "#/shared-services/external-observability/external-call.recorder";
import {
	openApiDurationSeconds,
	openApiRequestsTotal,
} from "#/shared-services/metrics";

/** W3C traceparent：version-traceid-spanid-flags */
const TRACEPARENT_PATTERN =
	/^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i;

/** 全零 trace-id / span-id 视为无效（W3C 规范） */
const INVALID_ID = /^0+$/;

/** 解析上游 traceparent；非法值整体丢弃，不做事后清洗 */
export function parseTraceparent(
	value: string | undefined,
): { traceKey: string; parentSpanId: string } | null {
	if (!value) return null;
	const matched = TRACEPARENT_PATTERN.exec(value.trim());
	if (!matched) return null;
	// W3C：version 为 ff 的 traceparent 视为无效
	if (matched[0].slice(0, 2).toLowerCase() === "ff") return null;
	const [, traceKey, parentSpanId] = matched;
	if (!traceKey || !parentSpanId) return null;
	if (INVALID_ID.test(traceKey) || INVALID_ID.test(parentSpanId)) return null;
	return {
		traceKey: traceKey.toLowerCase(),
		parentSpanId: parentSpanId.toLowerCase(),
	};
}

/** 本次请求的端点标识（METHOD /path），用于轨迹命名与指标标签 */
export function openApiEndpoint(): string {
	const request = getRequest();
	const pathname = new URL(request.url).pathname;
	return `${request.method} ${pathname}`;
}

/** 记录一次开放 API 请求的指标 */
export function recordOpenApiRequest(input: {
	endpoint: string;
	clientType: ClientType | "none";
	ok: boolean;
	durationMs: number;
}): void {
	openApiRequestsTotal.inc({
		endpoint: input.endpoint,
		client_type: input.clientType,
		result: input.ok ? "success" : "failure",
	});
	openApiDurationSeconds.observe(input.durationMs / 1000, {
		endpoint: input.endpoint,
		client_type: input.clientType,
	});
}

/**
 * 入站链路中间件：每个开放 API 请求一条链
 * 失败不阻断业务——链路写入异常在 startTrace 内部降级
 */
export const openApiObservability = createMiddleware().server(
	async ({ next }) => {
		const upstream = parseTraceparent(getRequestHeader("traceparent"));
		const scope = await startTrace({
			source: "open-api",
			name: openApiEndpoint(),
			traceKey: upstream?.traceKey ?? newTraceKey(),
			parentSpanId: upstream?.parentSpanId,
			context: { ip: getRequestIP({ xForwardedFor: true }) ?? null },
		});
		try {
			return await scope.run(async () => next());
		} finally {
			await scope.finish();
		}
	},
);
