/**
 * 开放 API 响应信封：字段结构、requestId/traceId 贯通、异常 → 错误码映射
 */

import { describe, expect, it, vi } from "vitest";
import { runWithExternalCallContext } from "#/shared-services/external-observability/external-call.context";
import { runWithRequestContext } from "#/shared-services/request-context";
import { RejectionError } from "#/utils/error-utils";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import {
	API_ERROR_CODES,
	apiFail,
	apiFailFromError,
	apiOk,
	OpenApiError,
} from "#/services/api-client/api-response.server";

/** 解析信封 */
async function readEnvelope(response: Response) {
	return (await response.json()) as Record<string, unknown>;
}

describe("apiOk", () => {
	it("返回成功信封并带上 requestId / traceId", async () => {
		const response = runWithExternalCallContext(
			{ traceKey: "a".repeat(32) },
			() =>
				runWithRequestContext({ requestId: "req-1" }, () => apiOk({ ok: 1 })),
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("x-request-id")).toBe("req-1");
		expect(response.headers.get("traceparent")).toContain("a".repeat(32));
		expect(await readEnvelope(response)).toEqual({
			success: true,
			code: "OK",
			message: null,
			data: { ok: 1 },
			requestId: "req-1",
			traceId: "a".repeat(32),
		});
	});

	it("自定义状态码与头部", async () => {
		const response = apiOk(
			{ token: "x" },
			{
				status: 201,
				headers: { "cache-control": "no-store" },
			},
		);
		expect(response.status).toBe(201);
		expect(response.headers.get("cache-control")).toBe("no-store");
	});
});

describe("apiFail", () => {
	it("按错误码带默认状态与文案", async () => {
		const response = apiFail("TOKEN_KIND_NOT_ALLOWED", {
			message: "该接口仅支持应用令牌",
		});
		expect(response.status).toBe(403);
		const body = await readEnvelope(response);
		expect(body.success).toBe(false);
		expect(body.code).toBe("TOKEN_KIND_NOT_ALLOWED");
		expect(body.message).toBe("该接口仅支持应用令牌");
		expect(body.data).toBeNull();
	});

	it("未传 message 时用错误码默认文案", async () => {
		const body = await readEnvelope(apiFail("RATE_LIMITED"));
		expect(body.message).toBe(API_ERROR_CODES.RATE_LIMITED.message);
	});
});

describe("apiFailFromError", () => {
	it("OpenApiError 用自带错误码", async () => {
		const response = apiFailFromError(
			new OpenApiError("NOT_FOUND", "单据不存在"),
		);
		expect(response.status).toBe(404);
		const body = await readEnvelope(response);
		expect(body.code).toBe("NOT_FOUND");
		expect(body.message).toBe("单据不存在");
	});

	it("RejectionError 归一为权限拒绝", async () => {
		const body = await readEnvelope(
			apiFailFromError(new RejectionError("该任务不属于你")),
		);
		expect(body.code).toBe("PERMISSION_DENIED");
	});

	it("中文业务错误归一为冲突", async () => {
		const body = await readEnvelope(
			apiFailFromError(new Error("该单据已结束，不能撤回")),
		);
		expect(body.code).toBe("CONFLICT");
	});

	it("技术错误不泄露内部细节", async () => {
		const body = await readEnvelope(
			apiFailFromError(new Error('relation "x" does not exist')),
		);
		expect(body.code).toBe("INTERNAL_ERROR");
		expect(body.message).toBe(API_ERROR_CODES.INTERNAL_ERROR.message);
	});
});
