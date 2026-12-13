/**
 * 通用 AI 会话存取测试：多会话读取、列表、整份保存（新建/更新）与删除
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRows, mockDb, updateChain, insertChain, returningRows } =
	vi.hoisted(() => {
		const rows = vi.fn().mockResolvedValue([]);
		const selectChain: Record<string, unknown> = {
			from: vi.fn(() => selectChain),
			where: vi.fn(() => selectChain),
			orderBy: vi.fn(() => selectChain),
			limit: vi.fn(() => selectChain),
		};
		Object.defineProperty(selectChain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				rows().then(onFulfilled),
		});
		const update: Record<string, unknown> = {
			set: vi.fn(() => update),
			where: vi.fn(() => update),
		};
		Object.defineProperty(update, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve(undefined).then(onFulfilled),
		});
		const returning = vi.fn().mockResolvedValue([{ id: "new-session" }]);
		const insert: Record<string, unknown> = {
			values: vi.fn(() => insert),
			returning,
		};
		return {
			mockRows: rows,
			mockDb: {
				select: vi.fn(() => selectChain),
				update: vi.fn(() => update),
				insert: vi.fn(() => insert),
			},
			updateChain: update,
			insertChain: insert,
			returningRows: returning,
		};
	});

vi.mock("#/db/index", () => ({ db: mockDb }));

import {
	deleteAiConversation,
	deriveConversationTitle,
	getAiConversation,
	listAiConversations,
	saveAiConversation,
} from "#/services/ai-conversation/ai-conversation.server";

/** 测试用场景/主体名：服务本身不解释语义，任意字符串即可 */
const TEST_SCENE = "demo.design";
const TEST_SUBJECT = "demo-subject";

const KEY = {
	scene: TEST_SCENE,
	subjectType: TEST_SUBJECT,
	subjectId: "11111111-1111-4111-8111-111111111111",
};

const MESSAGES = [
	{ id: "u1", role: "user" as const, content: "创建一个表单" },
	{
		id: "a1",
		role: "assistant" as const,
		content: "已完成。",
		meta: { status: "applied", instruction: "创建一个表单" },
	},
];

describe("deriveConversationTitle", () => {
	it("取首条用户指令并截断", () => {
		const title = deriveConversationTitle(MESSAGES);
		expect(title).toBe("创建一个表单");
	});

	it("超长标题补省略号", () => {
		const title = deriveConversationTitle([
			{
				id: "u1",
				role: "user",
				content: "帮我创建一个包含明细与合计的差旅报销申请表单，需要审批流程",
			},
		]);
		expect(title?.endsWith("…")).toBe(true);
		expect(title?.replace("…", "")).toHaveLength(24);
	});

	it("无用户消息返回 null", () => {
		expect(
			deriveConversationTitle([
				{ id: "a1", role: "assistant", content: "你好" },
			]),
		).toBeNull();
	});
});

describe("getAiConversation", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("返回最近会话的消息与 id", async () => {
		mockRows.mockResolvedValue([{ id: "row-1", messages: MESSAGES }]);
		await expect(getAiConversation(KEY)).resolves.toEqual({
			id: "row-1",
			messages: MESSAGES,
		});
	});

	it("不存在时返回 null", async () => {
		await expect(getAiConversation(KEY)).resolves.toBeNull();
	});

	it("旧数据顶层 status/instruction 归并进 meta", async () => {
		mockRows.mockResolvedValue([
			{
				id: "row-1",
				messages: [
					{
						id: "a1",
						role: "assistant",
						content: "已完成。",
						status: "applied",
						instruction: "创建一个表单",
					},
				],
			},
		]);
		await expect(getAiConversation(KEY, "row-1")).resolves.toEqual({
			id: "row-1",
			messages: [
				{
					id: "a1",
					role: "assistant",
					content: "已完成。",
					meta: { status: "applied", instruction: "创建一个表单" },
				},
			],
		});
	});
});

describe("listAiConversations", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("返回摘要并把时间转 ISO", async () => {
		const updatedAt = new Date("2026-12-12T02:00:00.000Z");
		mockRows.mockResolvedValue([{ id: "s1", title: "差旅报销", updatedAt }]);
		await expect(listAiConversations(KEY)).resolves.toEqual([
			{ id: "s1", title: "差旅报销", updatedAt: updatedAt.toISOString() },
		]);
	});
});

describe("saveAiConversation", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("带会话 id 且存在时更新并保留原标题", async () => {
		mockRows.mockResolvedValue([{ id: "row-1", title: "旧标题" }]);
		await expect(
			saveAiConversation({
				...KEY,
				conversationId: "row-1",
				messages: MESSAGES,
				ownerId: "user-1",
			}),
		).resolves.toEqual({ id: "row-1" });

		expect(mockDb.update).toHaveBeenCalled();
		const setArg = (updateChain.set as ReturnType<typeof vi.fn>).mock
			.calls[0][0] as Record<string, unknown>;
		expect(setArg.messages).toEqual(MESSAGES);
		expect(setArg.ownerId).toBe("user-1");
		expect(setArg.title).toBe("旧标题");
	});

	it("不带会话 id 时新建并自动生成标题", async () => {
		await expect(
			saveAiConversation({ ...KEY, messages: MESSAGES }),
		).resolves.toEqual({ id: "new-session" });

		expect(mockDb.insert).toHaveBeenCalled();
		const values = (insertChain.values as ReturnType<typeof vi.fn>).mock
			.calls[0][0] as Record<string, unknown>;
		expect(values).toMatchObject({
			scene: TEST_SCENE,
			subjectType: TEST_SUBJECT,
			subjectId: KEY.subjectId,
			messages: MESSAGES,
			title: "创建一个表单",
		});
		expect(returningRows).toHaveBeenCalled();
	});

	it("会话 id 不存在时回退为新建", async () => {
		await saveAiConversation({
			...KEY,
			conversationId: "missing",
			messages: MESSAGES,
		});
		expect(mockDb.insert).toHaveBeenCalled();
	});
});

describe("deleteAiConversation", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("按 id 软删会话", async () => {
		await deleteAiConversation(KEY, "row-1");

		expect(mockDb.update).toHaveBeenCalled();
		const setArg = (updateChain.set as ReturnType<typeof vi.fn>).mock
			.calls[0][0] as Record<string, unknown>;
		expect(setArg.deletedAt).toBeInstanceOf(Date);
	});
});
