/**
 * OpenAI 兼容代理测试：请求体校验、SSE 编码（增量 / 终止哨兵 / 流内错误）、无厂商与上游失败路径
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetAiRawClient, mockInc, mockObserve } = vi.hoisted(() => ({
	mockGetAiRawClient: vi.fn(),
	mockInc: vi.fn(),
	mockObserve: vi.fn(),
}));

vi.mock("../ai.provider", () => ({
	getAiRawClient: mockGetAiRawClient,
}));

// 外部调用观测按其真实实现运行（含真实 observeExternalStream），只拦截日志与指标出口，
// 以验证「AI 调用确实计入 external_calls_total」
vi.mock("#/shared-services/logger", () => ({
	logger: {
		debug: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		error: vi.fn(),
	},
}));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: mockInc },
	externalCallDurationSeconds: { observe: mockObserve },
	externalCallAttemptsTotal: { inc: vi.fn() },
	externalCallFailuresTotal: { inc: vi.fn() },
	externalTracesTotal: { inc: vi.fn() },
	externalCallWriteFailuresTotal: { inc: vi.fn() },
	externalCallRetryQueueDepth: { set: vi.fn() },
}));
// 采集层的落库与策略读取在单测里由桩替代：只验证「AI 调用确实产生记录与指标」
vi.mock("#/db", () => ({
	db: {
		insert: vi.fn(() => ({ values: vi.fn().mockResolvedValue(undefined) })),
	},
}));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: vi.fn(),
	flushExternalCalls: vi.fn().mockResolvedValue(undefined),
	shutdownExternalCallWriter: vi.fn(),
}));
vi.mock("#/shared-services/external-observability/external-call.cache", () => ({
	getExternalTargetPolicy: vi.fn(async (code: string) => ({
		code,
		registered: false,
		timeoutMs: 10_000,
		maxAttempts: 1,
		capture: "meta",
		alertOnFailure: true,
		silenceWindowSeconds: 0,
		injectTraceparent: false,
		injectIdempotencyKey: false,
		retryableKinds: ["timeout", "network", "http_5xx", "rate_limit"],
		baseSeconds: 60,
		maxSeconds: 1800,
	})),
	invalidateExternalTargetPolicy: vi.fn(),
	listEnabledTargetCodes: vi.fn().mockResolvedValue([]),
}));

import {
	encodeOpenAiSseStream,
	openAiChatRequestSchema,
	openAiErrorResponse,
	proxyOpenAiChat,
} from "../ai.proxy.server";

/** 逐块产出的异步迭代器 */
async function* fromArray<T>(items: T[]): AsyncGenerator<T> {
	for (const item of items) yield item;
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("openAiChatRequestSchema", () => {
	it("接受文本与多模态内容块（system 可置于首位）", () => {
		const parsed = openAiChatRequestSchema.safeParse({
			messages: [
				{ role: "system", content: "你是助手" },
				{ role: "user", content: "hi" },
				{
					role: "user",
					content: [{ type: "text", text: "看图" }],
				},
			],
			stream: true,
		});
		expect(parsed.success).toBe(true);
	});

	it("空消息数组与非法角色被拒绝", () => {
		expect(openAiChatRequestSchema.safeParse({ messages: [] }).success).toBe(
			false,
		);
		expect(
			openAiChatRequestSchema.safeParse({
				messages: [{ role: "tool", content: "x" }],
			}).success,
		).toBe(false);
	});
});

describe("encodeOpenAiSseStream", () => {
	it("逐块编码为 data 行并以 [DONE] 收尾", async () => {
		const stream = encodeOpenAiSseStream(fromArray([{ a: 1 }, { b: 2 }]));
		const text = await new Response(stream).text();
		expect(text).toBe('data: {"a":1}\n\ndata: {"b":2}\n\ndata: [DONE]\n\n');
	});

	it("流内异常编码为 error 事件后收尾（不再抛出）", async () => {
		async function* failing(): AsyncGenerator<unknown> {
			yield { ok: 1 };
			throw new Error("上游断流");
		}
		const text = await new Response(encodeOpenAiSseStream(failing())).text();
		expect(text).toContain('data: {"ok":1}\n\n');
		expect(text).toContain('data: {"error":{"message":"上游断流"}}\n\n');
	});
});

describe("proxyOpenAiChat", () => {
	it("无可用厂商时返回 503 JSON 错误体", async () => {
		mockGetAiRawClient.mockResolvedValue(null);
		const res = await proxyOpenAiChat({
			messages: [{ role: "user", content: "hi" }],
		});
		expect(res.status).toBe(503);
		expect(await res.json()).toEqual({
			error: { message: "AI 客户端未配置，请检查 ai_providers 配置" },
		});
	});

	it("直通厂商流式增量并以 [DONE] 收尾", async () => {
		const create = vi
			.fn()
			.mockResolvedValue(
				fromArray([
					{ choices: [{ delta: { content: "你" } }] },
					{ choices: [{ delta: { content: "好" }, finish_reason: "stop" }] },
				]),
			);
		mockGetAiRawClient.mockResolvedValue({
			client: { chat: { completions: { create } } },
			model: "deepseek-chat",
		});

		const res = await proxyOpenAiChat({
			messages: [{ role: "user", content: "hi" }],
			providerId: "deepseek",
		});
		expect(res.headers.get("content-type")).toContain("text/event-stream");
		expect(create).toHaveBeenCalledWith(
			expect.objectContaining({ model: "deepseek-chat", stream: true }),
			expect.anything(),
		);

		const text = await res.text();
		expect(text).toContain(
			'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
		);
		expect(text.endsWith("data: [DONE]\n\n")).toBe(true);
	});

	it("上游请求失败时返回 502 JSON 错误体", async () => {
		const create = vi.fn().mockRejectedValue(new Error("401 Unauthorized"));
		mockGetAiRawClient.mockResolvedValue({
			client: { chat: { completions: { create } } },
			model: "deepseek-chat",
		});

		const res = await proxyOpenAiChat({
			messages: [{ role: "user", content: "hi" }],
		});
		expect(res.status).toBe(502);
		expect(await res.json()).toEqual({
			error: { message: "401 Unauthorized" },
		});
		expect(mockInc).toHaveBeenCalledWith(
			expect.objectContaining({
				system: "ai",
				outcome: expect.stringMatching(/failed|dead/),
			}),
		);
	});

	it("流结束后记一次成功的外部调用（duration 覆盖整段流）", async () => {
		const create = vi.fn().mockResolvedValue(fromArray([{ a: 1 }]));
		mockGetAiRawClient.mockResolvedValue({
			client: { chat: { completions: { create } } },
			model: "deepseek-chat",
		});

		const res = await proxyOpenAiChat({
			messages: [{ role: "user", content: "hi" }],
			providerId: "deepseek",
		});
		// 消费完整流后观测器才计入结果
		await res.text();

		expect(mockInc).toHaveBeenCalledWith(
			expect.objectContaining({ system: "ai", outcome: "success" }),
		);
		expect(mockObserve).toHaveBeenCalled();
	});

	it("客户端主动取消建立流时不记失败", async () => {
		const abortErr = new Error("This operation was aborted");
		abortErr.name = "AbortError";
		const create = vi.fn().mockRejectedValue(abortErr);
		mockGetAiRawClient.mockResolvedValue({
			client: { chat: { completions: { create } } },
			model: "deepseek-chat",
		});

		const res = await proxyOpenAiChat({
			messages: [{ role: "user", content: "hi" }],
			signal: AbortSignal.abort(),
		});
		expect(res.status).toBe(502);
		expect(mockInc).not.toHaveBeenCalled();
	});
});

describe("openAiErrorResponse", () => {
	it("返回带状态码的 JSON 错误体，客户端可按 error.message 读文案", async () => {
		const res = openAiErrorResponse(401, "无效的 API 密钥");

		expect(res.status).toBe(401);
		expect(res.headers.get("content-type")).toBe(
			"application/json; charset=utf-8",
		);
		expect(await res.json()).toEqual({
			error: { message: "无效的 API 密钥" },
		});
	});

	it("不同状态码原样透出（4xx / 5xx 均可表达）", async () => {
		expect(openAiErrorResponse(503, "无可用厂商").status).toBe(503);
		expect(openAiErrorResponse(400, "参数不合法").status).toBe(400);
	});

	it("文案中的特殊字符经 JSON 转义后可被解析回原值", async () => {
		const message = '包含"引号"与\n换行';

		const body = (await openAiErrorResponse(500, message).json()) as {
			error: { message: string };
		};

		expect(body.error.message).toBe(message);
	});
});
