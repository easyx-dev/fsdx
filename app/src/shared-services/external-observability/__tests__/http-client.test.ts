/**
 * 自带观测的出站 HTTP 客户端测试：transport 注入、非 2xx 判负、超时归类、采集级别
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockEnqueue, mockPolicy, mockDb } = vi.hoisted(() => ({
	mockEnqueue: vi.fn(),
	mockPolicy: vi.fn(),
	mockDb: {
		insert: vi.fn(() => ({ values: vi.fn().mockResolvedValue(undefined) })),
	},
}));

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: mockEnqueue,
	flushExternalCalls: vi.fn().mockResolvedValue(undefined),
	shutdownExternalCallWriter: vi.fn(),
}));
vi.mock("#/shared-services/external-observability/external-call.cache", () => ({
	getExternalTargetPolicy: mockPolicy,
	invalidateExternalTargetPolicy: vi.fn(),
	listEnabledTargetCodes: vi.fn().mockResolvedValue([]),
}));
vi.mock("#/shared-services/logger", () => ({
	logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: vi.fn() },
	externalCallDurationSeconds: { observe: vi.fn() },
	externalCallAttemptsTotal: { inc: vi.fn() },
	externalCallFailuresTotal: { inc: vi.fn() },
	externalTracesTotal: { inc: vi.fn() },
	externalCallWriteFailuresTotal: { inc: vi.fn() },
	externalCallRetryQueueDepth: { set: vi.fn() },
}));

import { DEFAULT_EXTERNAL_TARGET_POLICY } from "#/constants/external-call";
import { createMockTransport } from "#/shared-services/external-observability/http-client.mock";
import {
	defaultHttpTransport,
	externalFetch,
} from "#/shared-services/external-observability/http-client.server";

/** 取入队的调用行 */
function callRows() {
	return mockEnqueue.mock.calls
		.map(([op]) => op)
		.filter((op) => op.type === "call")
		.map((op) => op.row);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockPolicy.mockResolvedValue({
		...DEFAULT_EXTERNAL_TARGET_POLICY,
		code: "demo",
	});
});

describe("externalFetch", () => {
	it("2xx 记成功，响应体按 capture 落库", async () => {
		const result = await externalFetch(
			{
				system: "demo",
				operation: "demo.op",
				method: "POST",
				url: "https://demo.test/api",
				requestBody: { a: 1 },
				replay: { mode: "http" },
			},
			{ transport: createMockTransport({ status: 200, body: { ok: true } }) },
		);

		expect(result.ok).toBe(true);
		expect(result.status).toBe(200);
		expect(result.callId).toBeTruthy();
		expect(callRows()[0]).toMatchObject({
			status: "success",
			httpStatus: 200,
			method: "POST",
		});
	});

	it("非 2xx 判负并采信 Retry-After（429 归为限流）", async () => {
		const result = await externalFetch(
			{
				system: "demo",
				operation: "demo.op",
				method: "POST",
				url: "https://demo.test/api",
				replay: { mode: "handler", key: "k" },
			},
			{
				transport: createMockTransport({
					status: 429,
					body: { error: "too many" },
					headers: { "retry-after": "30" },
				}),
			},
		);

		expect(result.ok).toBe(false);
		const row = callRows()[0];
		expect(row).toMatchObject({
			status: "failed",
			errorKind: "rate_limit",
			retryAfterSeconds: 30,
			httpStatus: 429,
		});
		expect(row.nextRetryAt).toBeInstanceOf(Date);
	});

	it("网络/超时错误照常抛出，调用记录落终态", async () => {
		await expect(
			externalFetch(
				{
					system: "demo",
					operation: "demo.op",
					url: "https://demo.test/api",
					replay: { mode: "handler" },
				},
				{ transport: createMockTransport({ timeout: true }) },
			),
		).rejects.toThrow();

		const row = callRows()[0];
		expect(row.errorKind).toBe("timeout");
		expect(["failed", "dead"]).toContain(row.status);
	});

	it("capture=none 时不留快照，但失败会强制升为摘要", async () => {
		await externalFetch(
			{
				system: "demo",
				operation: "demo.op",
				url: "https://demo.test/api",
				headers: { authorization: "Bearer secret" },
				capture: "none",
			},
			{ transport: createMockTransport({ status: 200 }) },
		);
		expect(callRows()[0].requestSnapshot).toBeNull();

		vi.clearAllMocks();
		mockPolicy.mockResolvedValue({
			...DEFAULT_EXTERNAL_TARGET_POLICY,
			code: "demo",
		});
		await externalFetch(
			{
				system: "demo",
				operation: "demo.op",
				url: "https://demo.test/api",
				headers: { authorization: "Bearer secret" },
				capture: "none",
				replay: { mode: "handler" },
			},
			{ transport: createMockTransport({ status: 500 }) },
		);
		const failed = callRows()[0];
		expect(failed.requestSnapshot).toMatchObject({ capture: "meta" });
		// 凭据头必须打码后才落库
		expect(
			(failed.requestSnapshot as { headers: Record<string, string> }).headers
				.authorization,
		).toBe("***");
	});

	it("URL 中的凭据参数落库前被打码", async () => {
		await externalFetch(
			{
				system: "demo",
				operation: "demo.op",
				url: "https://demo.test/api?token=abc&page=2",
			},
			{ transport: createMockTransport({ status: 200 }) },
		);
		const row = callRows()[0];
		expect(row.url).toContain("page=2");
		expect(row.url).not.toContain("token=abc");
	});
});

describe("defaultHttpTransport", () => {
	it("把观测请求原样转交 globalThis.fetch（方法 / 头 / 体 / 信号）", async () => {
		const response = new Response("ok");
		const mockFetch = vi.fn().mockResolvedValue(response);
		vi.stubGlobal("fetch", mockFetch);
		const controller = new AbortController();

		const result = await defaultHttpTransport({
			method: "POST",
			url: "https://partner.test/api",
			headers: { "content-type": "application/json" },
			body: '{"a":1}',
			signal: controller.signal,
		});

		expect(result).toBe(response);
		expect(mockFetch).toHaveBeenCalledWith("https://partner.test/api", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: '{"a":1}',
			signal: controller.signal,
		});
	});

	it("无体请求的 body / signal 为 undefined（GET 不带体）", async () => {
		const mockFetch = vi.fn().mockResolvedValue(new Response(""));
		vi.stubGlobal("fetch", mockFetch);

		await defaultHttpTransport({
			method: "GET",
			url: "https://partner.test/api",
			headers: {},
		});

		expect(mockFetch).toHaveBeenCalledWith("https://partner.test/api", {
			method: "GET",
			headers: {},
			body: undefined,
			signal: undefined,
		});
	});

	it("网络错误原样抛出（由采集层归因，不在传输层吞掉）", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockRejectedValue(new Error("fetch failed")),
		);

		await expect(
			defaultHttpTransport({
				method: "GET",
				url: "https://partner.test/api",
				headers: {},
			}),
		).rejects.toThrow("fetch failed");
	});

	it("非 2xx 响应也算成功返回（判负交给采集层的 interpret）", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response("bad", { status: 503 })),
		);

		const response = await defaultHttpTransport({
			method: "GET",
			url: "https://partner.test/api",
			headers: {},
		});

		expect(response.status).toBe(503);
	});
});
