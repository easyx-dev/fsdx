/**
 * 开放 API 观测：透传/生成 traceparent，并在首次出站调用时惰性建立调用链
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
import {
	newTraceKey,
	runWithExternalCallContext,
} from "#/shared-services/external-observability/external-call.context";
import {
	type ExternalTraceScope,
	startTrace,
} from "#/shared-services/external-observability/external-call.recorder";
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
 * 入站链路中间件：惰性建链——只有请求内部真正发生出站调用时才落链行
 *
 * 纯查询类请求（列表、换 token）不产生 `total=0` 的空链，避免淹没管理端「调用链」；
 * 无论是否建链，trace-id 都会透传给下游出站调用并在响应头/信封回写，仍可跨系统串联。
 */
export const openApiObservability = createMiddleware().server(
	async ({ next }) => {
		const upstream = parseTraceparent(getRequestHeader("traceparent"));
		const traceKey = upstream?.traceKey ?? newTraceKey();
		const parentSpanId = upstream?.parentSpanId;
		const name = openApiEndpoint();
		const ip = getRequestIP({ xForwardedFor: true }) ?? null;

		let scope: ExternalTraceScope | undefined;
		let pending: Promise<void> | undefined;
		/** 首次出站调用前建立链路行并入当前上下文（幂等） */
		const ensureTrace = async (): Promise<void> => {
			if (scope) return;
			pending ??= (async () => {
				const created = await startTrace({
					source: "open-api",
					name,
					traceKey,
					parentSpanId,
					context: { ip },
				});
				created.attach();
				scope = created;
			})();
			await pending;
		};

		try {
			return await runWithExternalCallContext(
				{ traceKey, parentSpanId, source: "open-api", ensureTrace },
				async () => next(),
			);
		} finally {
			await scope?.finish();
		}
	},
);
