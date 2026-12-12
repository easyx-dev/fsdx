/**
 * 开放 API 统一响应信封
 *
 * 成功与失败同构（success / code / message / data / requestId / traceId），
 * 调用方按 code 判定结果、按 requestId + traceId 反查日志与调用链。
 */

import {
	formatTraceparent,
	getExternalCallContext,
	newSpanId,
} from "#/shared-services/external-observability/external-call.context";
import { logger } from "#/shared-services/logger";
import { getRequestId } from "#/shared-services/request-context";
import {
	classifyError,
	getErrorMessage,
	RejectionError,
	sanitizeError,
} from "#/utils/error-utils";

/** 错误码定义：默认 HTTP 状态与文案 */
export const API_ERROR_CODES = {
	INVALID_PARAMS: { status: 400, message: "请求参数不合法" },
	UNAUTHORIZED: { status: 401, message: "缺少访问令牌" },
	INVALID_CREDENTIALS: {
		status: 401,
		message: "client_id 或 client_secret 无效",
	},
	TOKEN_INVALID: { status: 401, message: "访问令牌无效或已过期" },
	APP_DISABLED: { status: 401, message: "接入应用不存在或已停用" },
	USER_DISABLED: { status: 403, message: "绑定的用户账号不存在或已停用" },
	TOKEN_KIND_NOT_ALLOWED: { status: 403, message: "该接口不支持当前令牌类型" },
	PERMISSION_DENIED: { status: 403, message: "当前令牌缺少所需权限" },
	NOT_FOUND: { status: 404, message: "资源不存在" },
	CONFLICT: { status: 409, message: "请求与当前状态冲突" },
	RATE_LIMITED: { status: 429, message: "请求过于频繁，请稍后重试" },
	INTERNAL_ERROR: { status: 500, message: "服务内部错误" },
} as const;

/** 成功码 */
export const API_OK = "OK";

/** 错误码 */
export type ApiErrorCode = keyof typeof API_ERROR_CODES;

/** 响应信封 */
export interface ApiEnvelope<T> {
	success: boolean;
	/** OK 或错误码 */
	code: string;
	/** 面向调用方的可读说明，成功时为 null */
	message: string | null;
	data: T | null;
	/** 本次请求的关联 ID（与日志、审计表同源） */
	requestId: string | null;
	/** 本次请求的 W3C trace-id（可回填到调用方链路） */
	traceId: string | null;
}

/** 响应附加参数 */
export interface ApiResponseInit {
	status?: number;
	headers?: Record<string, string>;
}

/** 组装信封与响应头 */
function buildResponse<T>(
	body: ApiEnvelope<T>,
	init: ApiResponseInit,
): Response {
	const headers = new Headers(init.headers);
	headers.set("content-type", "application/json; charset=utf-8");
	if (body.requestId) headers.set("x-request-id", body.requestId);
	const traceKey = body.traceId;
	if (traceKey) {
		const traceparent = formatTraceparent(traceKey, newSpanId());
		if (traceparent) headers.set("traceparent", traceparent);
	}
	return new Response(JSON.stringify(body), {
		status: init.status ?? 200,
		headers,
	});
}

/** 成功响应 */
export function apiOk<T>(data: T, init: ApiResponseInit = {}): Response {
	return buildResponse<T>(
		{
			success: true,
			code: API_OK,
			message: null,
			data,
			requestId: getRequestId() ?? null,
			traceId: getExternalCallContext()?.traceKey ?? null,
		},
		init,
	);
}

/** 失败响应：默认文案与状态取自错误码定义 */
export function apiFail(
	code: ApiErrorCode,
	init: ApiResponseInit & { message?: string } = {},
): Response {
	const definition = API_ERROR_CODES[code];
	return buildResponse<never>(
		{
			success: false,
			code,
			message: init.message ?? definition.message,
			data: null,
			requestId: getRequestId() ?? null,
			traceId: getExternalCallContext()?.traceKey ?? null,
		},
		{ status: init.status ?? definition.status, headers: init.headers },
	);
}

/** 开放 API 业务错误：显式携带错误码，避免靠文案猜 HTTP 状态 */
export class OpenApiError extends Error {
	code: ApiErrorCode;

	constructor(code: ApiErrorCode, message?: string) {
		super(message ?? API_ERROR_CODES[code].message);
		this.name = "OpenApiError";
		this.code = code;
	}
}

/**
 * 异常 → 失败信封
 * 业务拒绝（中文文案）按 409 冲突返回；技术错误只返回兜底文案并落 error 日志
 */
export function apiFailFromError(error: unknown): Response {
	if (error instanceof OpenApiError) {
		return apiFail(error.code, { message: error.message });
	}
	if (error instanceof RejectionError) {
		return apiFail("PERMISSION_DENIED", { message: error.message });
	}
	const kind = classifyError(error);
	if (kind === "validation") return apiFail("INVALID_PARAMS");
	if (kind === "business") {
		return apiFail("CONFLICT", { message: getErrorMessage(error) });
	}
	// 技术错误脱敏后落日志：SQL / 堆栈里的连接串、字段值不进日志
	logger.error(
		{
			err: sanitizeError(error, process.env.NODE_ENV === "development"),
			requestId: getRequestId(),
		},
		"开放 API 处理失败",
	);
	return apiFail("INTERNAL_ERROR");
}
