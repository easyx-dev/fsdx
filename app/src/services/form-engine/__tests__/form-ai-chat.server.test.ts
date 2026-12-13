/**
 * 表单 AI 对话编排测试：流式正文、补丁校验回灌、耗尽兜底与中止
 *
 * 覆盖服务端编排的关键分支：模型输出的补丁先经 applyFormOperations，
 * 再走 zod + lint；失败把结构化问题回灌重试，成功则以 AG-UI 事件流收发。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockStreamAiChat, mockRows, mockDb } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: Record<string, unknown> = {
		from: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
		leftJoin: vi.fn(() => chain),
		where: vi.fn(() => chain),
		limit: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});
	return {
		mockStreamAiChat: vi.fn(),
		mockRows: rows,
		mockDb: { select: vi.fn(() => chain) },
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));
vi.mock("#/shared-services/ai/ai.server", () => ({
	streamAiChat: mockStreamAiChat,
	completeText: vi.fn(),
}));
vi.mock("#/services/form-engine/form-reference.server", () => ({
	APP_REFERENCE_SOURCES: [],
}));

import { createFormAiChatResponse } from "#/services/form-engine/form-ai-chat.server";

const SCHEMA: FormSchema = {
	version: 1,
	title: "报销单",
	fields: [{ key: "title", type: "text", label: "标题" }],
};

/** 让本次 streamAiChat 逐段产出指定正文 */
function queueStream(...texts: string[]): void {
	mockStreamAiChat.mockImplementationOnce(async function* () {
		for (const text of texts) {
			yield { type: "TEXT_MESSAGE_CONTENT", delta: text };
		}
	});
}

const patchReply = (operations: unknown, prose = "已完成。"): string =>
	`${prose}\n\n\`\`\`json\n${JSON.stringify({ operations })}\n\`\`\``;

const validAdd = [
	{
		op: "add_field",
		field: { key: "remark", type: "text", label: "备注" },
	},
];

/** 悬空公式：lint 应拦下并回灌 */
const danglingAdd = [
	{
		op: "add_field",
		field: {
			key: "total",
			type: "number",
			label: "合计",
			computed: "ghost * 2",
		},
	},
];

async function run(signal = new AbortController().signal) {
	return createFormAiChatResponse(
		{
			messages: [{ role: "user", content: "加一个备注字段" }],
			schema: SCHEMA,
			selection: [],
		},
		signal,
	).text();
}

describe("createFormAiChatResponse", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("流式转发正文并在补丁通过后结束", async () => {
		queueStream(patchReply(validAdd));
		const output = await run();

		expect(output).toContain("已完成");
		expect(output).toContain("RUN_FINISHED");
		expect(mockStreamAiChat).toHaveBeenCalledTimes(1);

		const call = mockStreamAiChat.mock.calls[0][0] as {
			systemPrompts: string[];
			modelOptions: Record<string, unknown>;
			messages: Array<{ role: string; content: string }>;
		};
		expect(call.modelOptions.temperature).toBe(0.2);
		expect(call.systemPrompts[0]).toContain("报销单");
		expect(call.messages.at(-1)?.content).toBe("加一个备注字段");
	});

	it("补丁语义不合法时回灌重试并输出修正提示", async () => {
		queueStream(patchReply(danglingAdd));
		queueStream(patchReply(validAdd, "已修正。"));

		const output = await run();

		expect(output).toContain("正在自动修正");
		expect(output).toContain("RUN_FINISHED");
		expect(mockStreamAiChat).toHaveBeenCalledTimes(2);

		const second = mockStreamAiChat.mock.calls[1][0] as {
			messages: Array<{ role: string; content: string }>;
		};
		expect(second.messages.at(-1)?.content).toContain("dangling_ref");
	});

	it("重试耗尽后输出错误事件", async () => {
		for (let index = 0; index < 3; index++) {
			queueStream(patchReply(danglingAdd));
		}
		const output = await run();

		expect(mockStreamAiChat).toHaveBeenCalledTimes(3);
		expect(output).toContain("未通过校验（已尝试 3 次）");
		expect(output).toContain("RUN_ERROR");
		expect(output).not.toContain("RUN_FINISHED");
	});

	it("纯问答（无补丁）直接结束", async () => {
		queueStream("这个表单目前的必填字段是标题。");
		const output = await run();

		expect(output).toContain("必填字段是标题");
		expect(output).toContain("RUN_FINISHED");
		expect(mockStreamAiChat).toHaveBeenCalledTimes(1);
	});

	it("请求已中止时不再发起模型调用", async () => {
		const controller = new AbortController();
		controller.abort();
		const output = await run(controller.signal);

		expect(output).toBe("");
		expect(mockStreamAiChat).not.toHaveBeenCalled();
	});
});
