/**
 * 服务端流式骨架测试：校验回灌重试、耗尽报错、中止与请求解析
 *
 * 线上协议是 AG-UI 事件流（SSE `data: {type:...}`），断言按事件载荷做。
 */

import { EventType, type StreamChunk } from "@tanstack/ai";
import { describe, expect, it } from "vitest";
import { createAiChatStreamResponse, readAiChatStreamRequest } from "../index";

/** SSE 正文 → 事件载荷列表 */
function parseEvents(text: string): Array<Record<string, unknown>> {
	return text
		.split("\n")
		.filter((line) => line.startsWith("data:"))
		.flatMap((line) => {
			try {
				return [JSON.parse(line.slice(5).trim()) as Record<string, unknown>];
			} catch {
				return [];
			}
		});
}

/** 按调用轮次产出不同正文的假模型（AG-UI 事件流） */
function fakeRunModel(contents: readonly string[]): {
	calls: number;
	run: () => AsyncIterable<StreamChunk>;
} {
	let calls = 0;
	return {
		get calls() {
			return calls;
		},
		run: () =>
			(async function* () {
				calls += 1;
				const messageId = `model-${calls}`;
				const content = contents[Math.min(calls - 1, contents.length - 1)];
				yield {
					type: EventType.TEXT_MESSAGE_START,
					messageId,
					role: "assistant",
				};
				if (content) {
					yield {
						type: EventType.TEXT_MESSAGE_CONTENT,
						messageId,
						delta: content,
					};
				}
				yield { type: EventType.TEXT_MESSAGE_END, messageId };
				yield {
					type: EventType.RUN_FINISHED,
					threadId: "model-thread",
					runId: `model-run-${calls}`,
				};
			})(),
	};
}

describe("createAiChatStreamResponse", () => {
	it("校验失败追加提示并回灌重试，通过后发 RUN_FINISHED", async () => {
		const model = fakeRunModel(["第一版", "修正版"]);
		const response = createAiChatStreamResponse({
			input: undefined,
			messages: [{ role: "user", content: "帮我生成" }],
			requestSignal: new AbortController().signal,
			threadId: "thread-1",
			runId: "run-1",
			prepare: async () => ({
				systemPrompt: "sys",
				validate: (raw) => (raw.includes("修正") ? null : "缺少字段"),
				buildRepairMessage: (issues, raw) => `修复：${issues}｜原文：${raw}`,
			}),
			runModel: () => model.run(),
			repairNotice: "\n（校验未通过，正在自动修正）\n",
		});

		const events = parseEvents(await response.text());

		expect(model.calls).toBe(2);
		const deltas = events
			.filter((event) => event.type === EventType.TEXT_MESSAGE_CONTENT)
			.map((event) => event.delta);
		expect(deltas).toContain("第一版");
		expect(deltas).toContain("修正版");
		expect(deltas).toContain("\n（校验未通过，正在自动修正）\n");
		// 回显请求的 run 标识，客户端据此对齐本轮
		expect(events[0]).toMatchObject({
			type: EventType.RUN_STARTED,
			threadId: "thread-1",
			runId: "run-1",
		});
		expect(events.at(-1)).toMatchObject({
			type: EventType.RUN_FINISHED,
			threadId: "thread-1",
			runId: "run-1",
		});
		// 多轮输出合并为一条助手消息（同一 messageId，只发一次 START）
		const starts = events.filter(
			(event) => event.type === EventType.TEXT_MESSAGE_START,
		);
		expect(starts).toHaveLength(1);
		const startId = starts[0]?.messageId;
		for (const event of events) {
			if (event.type === EventType.TEXT_MESSAGE_CONTENT) {
				expect(event.messageId).toBe(startId);
			}
		}
	});

	it("耗尽尝试次数后发 RUN_ERROR", async () => {
		const model = fakeRunModel(["无效输出"]);
		const response = createAiChatStreamResponse({
			input: undefined,
			messages: [{ role: "user", content: "帮我生成" }],
			requestSignal: new AbortController().signal,
			prepare: async () => ({
				systemPrompt: "sys",
				validate: () => "一直不合法",
				buildRepairMessage: (issues) => issues,
			}),
			runModel: () => model.run(),
			maxAttempts: 2,
		});

		const events = parseEvents(await response.text());

		expect(model.calls).toBe(2);
		const last = events.at(-1);
		expect(last?.type).toBe(EventType.RUN_ERROR);
		expect(String(last?.message)).toContain("AI 输出未通过校验（已尝试 2 次）");
		expect(String(last?.message)).toContain("一直不合法");
	});

	it("清洗助手历史后再交给模型", async () => {
		let sent: Array<{ role: string; content: string }> = [];
		const response = createAiChatStreamResponse({
			input: undefined,
			messages: [
				{ role: "user", content: "生成表单" },
				{ role: "assistant", content: "已生成```json\n{}\n```" },
			],
			requestSignal: new AbortController().signal,
			sanitizeAssistantText: (text) => text.replace(/```json[\s\S]*```/, ""),
			prepare: async () => ({
				systemPrompt: "sys",
				validate: () => null,
				buildRepairMessage: () => "",
			}),
			runModel: (params) => {
				sent = params.messages;
				return fakeRunModel(["完成"]).run();
			},
		});

		await response.text();
		expect(sent).toEqual([
			{ role: "user", content: "生成表单" },
			{ role: "assistant", content: "已生成" },
		]);
	});

	it("请求已中止时不输出内容", async () => {
		const controller = new AbortController();
		controller.abort();
		const model = fakeRunModel(["不应出现"]);
		const response = createAiChatStreamResponse({
			input: undefined,
			messages: [{ role: "user", content: "hi" }],
			requestSignal: controller.signal,
			prepare: async () => ({
				systemPrompt: "sys",
				validate: () => null,
				buildRepairMessage: () => "",
			}),
			runModel: () => model.run(),
		});

		expect(await response.text()).toBe("");
		expect(model.calls).toBe(0);
	});
});

describe("readAiChatStreamRequest", () => {
	it("提取文本消息、领域附加字段与本轮图片", () => {
		const request = readAiChatStreamRequest({
			threadId: "thread-1",
			runId: "run-1",
			messages: [
				{ id: "u1", role: "user", content: "加一个字段" },
				{
					id: "a1",
					role: "assistant",
					content: [{ type: "text", content: "好的" }],
				},
				{ id: "t1", role: "tool", content: "工具结果" },
			],
			forwardedProps: {
				schema: { fields: [] },
				attachments: [
					{ dataUrl: "data:image/png;base64,AAAA", mimeType: "image/png" },
					{ dataUrl: "" },
				],
			},
		});

		expect(request?.messages).toEqual([
			{ role: "user", content: "加一个字段" },
			{ role: "assistant", content: "好的" },
		]);
		expect(request?.forwardedProps.schema).toEqual({ fields: [] });
		expect(request?.attachments).toHaveLength(1);
		expect(request?.attachments[0]?.dataUrl).toBe("data:image/png;base64,AAAA");
		expect(request?.threadId).toBe("thread-1");
		expect(request?.runId).toBe("run-1");
	});

	it("消息结构不可用时返回 null", () => {
		expect(readAiChatStreamRequest(undefined)).toBeNull();
		expect(readAiChatStreamRequest({})).toBeNull();
		expect(readAiChatStreamRequest({ messages: "oops" })).toBeNull();
	});
});
