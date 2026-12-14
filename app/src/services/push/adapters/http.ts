/**
 * 通用 HTTP 适配器：把通知 POST 到业务方自己的接口
 *
 * 成功判定：2xx 且（若配置了 `successPath`）响应 JSON 在该路径上的值为真。
 * 只有这两条同时满足才算投递成功——否则「接口 200 但业务失败」会被误判为已送达。
 */
import { createHmac } from "node:crypto";
import type { HttpChannelConfig } from "#/types/push";
import {
	type AdapterInput,
	type AdapterResult,
	classifyError,
	errorKindFromStatus,
	truncateResponseBody,
} from "./types";

/** 默认超时（毫秒）：外部接口挂住不能拖住整条投递链 */
const DEFAULT_TIMEOUT_MS = 10_000;

/** 在请求体模板里替换 {{key}} 占位符 */
function fillBodyTemplate(
	template: string,
	vars: Record<string, string>,
): string {
	return template.replace(
		/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g,
		(_all, key: string) => vars[key] ?? "",
	);
}

/** 按配置生成鉴权头 */
function authHeaders(config: HttpChannelConfig): Record<string, string> {
	const auth = config.auth ?? { type: "none" };
	if (auth.type === "bearer" && auth.token) {
		return { Authorization: `Bearer ${auth.token}` };
	}
	if (auth.type === "basic" && auth.token) {
		// token 约定为 "user:password" 的 base64 前原文，避免再多两个凭据字段
		return {
			Authorization: `Basic ${Buffer.from(auth.token).toString("base64")}`,
		};
	}
	return {};
}

/** 读取 `a.b[0].c` 形式的 JSON 路径 */
function readJsonPath(data: unknown, path: string): unknown {
	return path
		.split(".")
		.map((segment) => segment.trim())
		.filter(Boolean)
		.reduce<unknown>((acc, segment) => {
			if (acc === null || acc === undefined) return undefined;
			const index = Number(segment);
			if (Number.isInteger(index) && Array.isArray(acc)) return acc[index];
			return (acc as Record<string, unknown>)[segment];
		}, data);
}

/** 组装请求变量：调用方变量为主，再叠加全部模板都可用的 title / content / time */
function buildRequestVars(input: AdapterInput): Record<string, string> {
	return {
		...input.variables,
		title: input.title ?? "",
		content: input.content,
		time: new Date().toISOString(),
	};
}

/** 组装请求头：JSON 默认头 + 渠道自定义头 + 鉴权头 */
function buildRequestHeaders(
	config: HttpChannelConfig,
): Record<string, string> {
	return {
		"Content-Type": "application/json",
		...config.headers,
		...authHeaders(config),
	};
}

/** 组装请求体：GET 不带体，其余走模板填充或默认 JSON 结构 */
function buildRequestBody(
	config: HttpChannelConfig,
	input: AdapterInput,
	vars: Record<string, string>,
): string | undefined {
	if (config.method === "GET") return undefined;
	if (config.bodyTemplate) return fillBodyTemplate(config.bodyTemplate, vars);
	return JSON.stringify({
		title: input.title,
		content: input.content,
		time: vars.time,
	});
}

/** 判定响应是否算投递成功：2xx，且配置了 successPath 时该路径上的值为真 */
function evaluateHttpResponse(
	response: Response,
	config: HttpChannelConfig,
	rawBody: string | undefined,
	responseBody: string | undefined,
): AdapterResult {
	if (!response.ok) {
		return {
			ok: false,
			errorKind: errorKindFromStatus(response.status),
			httpStatus: response.status,
			error: `接口返回 ${response.status}`,
			responseBody,
		};
	}
	if (config.successPath) {
		let parsed: unknown;
		try {
			parsed = rawBody ? JSON.parse(rawBody) : undefined;
		} catch {
			return {
				ok: false,
				errorKind: "config",
				httpStatus: response.status,
				error: `响应不是 JSON，无法按 successPath=${config.successPath} 判定`,
				responseBody,
			};
		}
		if (!readJsonPath(parsed, config.successPath)) {
			return {
				ok: false,
				errorKind: "config",
				httpStatus: response.status,
				error: `响应中 ${config.successPath} 不为真，按失败处理`,
				responseBody,
			};
		}
	}
	return { ok: true, httpStatus: response.status, responseBody };
}

/** 发送一次 HTTP 请求 */
export async function sendHttp(input: AdapterInput): Promise<AdapterResult> {
	const config = input.channel.config as HttpChannelConfig;
	const url = input.channel.target;
	if (!url) {
		return { ok: false, errorKind: "config", error: "HTTP 渠道未配置目标 URL" };
	}

	const vars = buildRequestVars(input);
	const headers = buildRequestHeaders(config);
	const body = buildRequestBody(config, input, vars);
	if (config.auth?.type === "hmac" && config.auth.token) {
		headers["X-Signature"] = createHmac("sha256", config.auth.token)
			.update(body ?? "")
			.digest("hex");
	}

	try {
		const response = await fetch(url, {
			method: config.method,
			headers,
			body,
			signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
		});
		const rawBody = await response.text().catch(() => undefined);
		const responseBody = truncateResponseBody(rawBody);

		return evaluateHttpResponse(response, config, rawBody, responseBody);
	} catch (err) {
		return classifyError(err);
	}
}
