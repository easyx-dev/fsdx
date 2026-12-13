/**
 * 通用 AI 对话编排测试：系统提示透传、图片多模态升格与 AG-UI 收尾
 */

import { EventType } from "@tanstack/ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockStreamAiChat } = vi.hoisted(() => ({
	mockStreamAiChat: vi.fn(),
}));

vi.mock("#/shared-services/ai/ai.server", () => ({
	streamAiChat: mockStreamAiChat,
	completeText: vi.fn(),
}));

import { createAiChatResponse } from "#/services/ai-chat/ai-chat.server";

/** 让本次 streamAiChat 产出指定正文（AG-UI 事件流） */
function queueStream(content: string): void {
	mockStreamAiChat.mockImplementationOnce(async function* () {
		const messageId = "model-1";
		yield { type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" };
		yield { type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta: content };
		yield { type: EventType.TEXT_MESSAGE_END, messageId };
		yield {
			type: EventType.RUN_FINISHED,
			threadId: "thread",
			runId: "run",
		};
	});
}

describe("createAiChatResponse", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("透传系统提示并流式输出正文", async () => {
		queueStream("你好");
		const output = await createAiChatResponse(
			{
				messages: [{ role: "user", content: "hi" }],
				systemPrompt: "你是助手",
				attachments: [],
			},
			new AbortController().signal,
		).text();

		expect(output).toContain("你好");
		expect(output).toContain("RUN_FINISHED");
		const call = mockStreamAiChat.mock.calls[0][0] as {
			systemPrompts?: string[];
			messages: Array<{ role: string; content: unknown }>;
		};
		expect(call.systemPrompts).toEqual(["你是助手"]);
		expect(call.messages).toEqual([{ role: "user", content: "hi" }]);
	});

	it("系统提示为空时不下发 systemPrompts", async () => {
		queueStream("好的");
		await createAiChatResponse(
			{
				messages: [{ role: "user", content: "hi" }],
				systemPrompt: "   ",
				attachments: [],
			},
			new AbortController().signal,
		).text();

		const call = mockStreamAiChat.mock.calls[0][0] as {
			systemPrompts?: string[];
		};
		expect(call.systemPrompts).toBeUndefined();
	});

	it("本轮图片挂到最后一条用户消息（data URL → base64 parts）", async () => {
		queueStream("看到了");
		await createAiChatResponse(
			{
				messages: [
					{ role: "user", content: "第一问" },
					{ role: "assistant", content: "回答" },
					{ role: "user", content: "这是什么" },
				],
				attachments: [
					{
						dataUrl: "data:image/png;base64,QUJD",
						mimeType: "image/png",
					},
				],
			},
			new AbortController().signal,
		).text();

		const call = mockStreamAiChat.mock.calls[0][0] as {
			messages: Array<{
				role: string;
				content: string | Array<Record<string, unknown>>;
			}>;
		};
		const last = call.messages.at(-1);
		expect(last?.role).toBe("user");
		expect(Array.isArray(last?.content)).toBe(true);
		const parts = last?.content as Array<Record<string, unknown>>;
		expect(parts[0]).toEqual({ type: "text", content: "这是什么" });
		expect(parts[1]).toEqual({
			type: "image",
			source: { type: "data", value: "QUJD", mimeType: "image/png" },
		});
		// 早期消息不受影响
		expect(call.messages[0]).toEqual({ role: "user", content: "第一问" });
	});

	it("请求已中止时不发起模型调用", async () => {
		const controller = new AbortController();
		controller.abort();
		const output = await createAiChatResponse(
			{ messages: [{ role: "user", content: "hi" }], attachments: [] },
			controller.signal,
		).text();

		expect(output).toBe("");
		expect(mockStreamAiChat).not.toHaveBeenCalled();
	});
});
