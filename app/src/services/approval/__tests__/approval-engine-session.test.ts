/**
 * 审批推进会话：写入原语与通知入队的行为测试
 *
 * 会话里的函数都靠注入的事务执行，因此这里用一个可编程的事务替身断言「写了什么」，
 * 而不是断言 SQL 文本——真实 SQL 由 drizzle 负责，测试关注的是状态机语义。
 */

import { createEmptyFlow } from "@fsdx/approval/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	writeInbox: vi.fn(async () => "message-1"),
	writeInboxBatch: vi.fn(async (items: unknown[]) => items.length),
	createTodo: vi.fn(async () => {}),
	dismissApprovalTodos: vi.fn(async () => {}),
	resolveApprovers: vi.fn(
		async (
			..._args: unknown[]
		): Promise<{ userIds: string[]; externalIds: string[] }> => ({
			userIds: [],
			externalIds: [],
		}),
	),
	resolveApprovalDueAt: vi.fn(async () => new Date("2026-01-01T08:00:00Z")),
	cancelWaitingTokens: vi.fn(async () => {}),
}));

vi.mock("#/services/message/message.server", () => ({
	writeInbox: mocks.writeInbox,
	writeInboxBatch: mocks.writeInboxBatch,
}));
vi.mock("#/services/todo/todo.server", () => ({
	createTodo: mocks.createTodo,
	dismissApprovalTodos: mocks.dismissApprovalTodos,
}));
vi.mock("#/services/approval/approval-approver.server", () => ({
	resolveApprovers: mocks.resolveApprovers,
}));
vi.mock("#/services/approval/approval-calendar.server", () => ({
	resolveApprovalDueAt: mocks.resolveApprovalDueAt,
}));
vi.mock("#/services/approval/approval-token.server", () => ({
	cancelWaitingTokens: mocks.cancelWaitingTokens,
}));

import type { ApprovalFlowConfig } from "@fsdx/approval/schema";
import {
	buildEngineSession,
	cancelAllPendingTasks,
	cancelTasks,
	createApproveTasks,
	type EngineSession,
	enterCcNode,
	finishInstance,
	insertRecord,
	nodeName,
	queueNotification,
	resolveDelayDueAt,
	runtimeContext,
	setNodeRun,
	skipNode,
	taskTitle,
} from "../approval-engine-session.server";

/** 事务替身：记录 insert / update 的载荷，select 返回预置行 */
function makeTx(selectRows: unknown[] = []) {
	const inserts: Array<{ table: unknown; values: unknown }> = [];
	const updates: Array<{ table: unknown; values: unknown }> = [];
	const chain: Record<string, unknown> = {};
	Object.assign(chain, {
		from: () => chain,
		where: () => chain,
		orderBy: () => chain,
		groupBy: () => chain,
		limit: () => Promise.resolve(selectRows),
		returning: () => Promise.resolve(selectRows),
		onConflictDoNothing: () => chain,
		onConflictDoUpdate: () => chain,
		set: (values: unknown) => {
			updates[updates.length - 1] = {
				table: updates[updates.length - 1]?.table,
				values,
			};
			return chain;
		},
		values: (values: unknown) => {
			inserts[inserts.length - 1] = {
				table: inserts[inserts.length - 1]?.table,
				values,
			};
			return chain;
		},
		then: (resolve: (value: unknown) => unknown) =>
			Promise.resolve(selectRows).then(resolve),
	});
	const tx = {
		insert: (table: unknown) => {
			inserts.push({ table, values: null });
			return chain;
		},
		update: (table: unknown) => {
			updates.push({ table, values: null });
			return chain;
		},
		select: () => chain,
		delete: () => chain,
	};
	return { tx, inserts, updates };
}

function makeInstance(overrides: Record<string, unknown> = {}) {
	return {
		id: "11111111-1111-4111-8111-111111111111",
		flowId: "22222222-2222-4222-8222-222222222222",
		flowVersion: 1,
		flowSnapshot: createEmptyFlow() as ApprovalFlowConfig,
		subjectType: "form_instance",
		subjectId: "33333333-3333-4333-8333-333333333333",
		subjectTitle: "测试单据",
		submitterId: "44444444-4444-4444-8444-444444444444",
		submitterKind: "client",
		status: "running",
		result: null,
		round: 1,
		baseSnapshot: {},
		currentSnapshot: { amount: 100 },
		externalApprovers: null,
		completedAt: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		...overrides,
	} as unknown as EngineSession["instance"];
}

function makeSession(tx: unknown, overrides: Record<string, unknown> = {}) {
	return buildEngineSession({
		tx: tx as never,
		instance: makeInstance(overrides),
		flow: createEmptyFlow(),
		actorKind: "client",
		actorId: "44444444-4444-4444-8444-444444444444",
		actorName: "张三",
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mocks.resolveApprovers.mockResolvedValue({ userIds: [], externalIds: [] });
});

describe("buildEngineSession", () => {
	it("初始化缓冲与缓存，缺省主体字段为空数组", () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		expect(session.outbox).toEqual([]);
		expect(session.entrySeqCache.size).toBe(0);
		expect(session.conditionIssues).toEqual([]);
		expect(session.subjectFields).toEqual([]);
		expect(session.actorKind).toBe("client");
	});
});

describe("nodeName / taskTitle", () => {
	it("有名称用名称，没名称回落 id", () => {
		expect(
			nodeName({
				kind: "end",
				id: "end_1",
				name: "结束",
				position: { x: 0, y: 0 },
			}),
		).toBe("结束");
		expect(
			nodeName({
				kind: "end",
				id: "end_1",
				position: { x: 0, y: 0 },
			} as never),
		).toBe("end_1");
	});

	it("任务标题拼接主体标题与节点名", () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		expect(
			taskTitle(session, {
				kind: "end",
				id: "end_1",
				name: "结束",
				position: { x: 0, y: 0 },
			}),
		).toBe("测试单据 · 结束");
	});
});

describe("runtimeContext", () => {
	it("求值异常按码收进 conditionIssues 而不是抛出", () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		const context = runtimeContext(session);
		expect(context.onIssue).toBeTypeOf("function");
		context.onIssue?.("condition_error", "字段不存在");
		expect(session.conditionIssues).toEqual(["condition_error: 字段不存在"]);
	});
});

describe("queueNotification", () => {
	it("任务通知写一条站内信并入队", async () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		await queueNotification(session, {
			kind: "task",
			taskId: "t-1",
			assigneeId: "u-1",
			title: "待审批：测试单据 · 审批",
			link: "/portal/approvals/i-1?task=t-1",
		});
		expect(mocks.writeInbox).toHaveBeenCalledTimes(1);
		expect(session.outbox).toHaveLength(1);
	});

	it("抄送通知走批量写站内信", async () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		await queueNotification(session, {
			kind: "cc",
			userIds: ["u-1", "u-2"],
			title: "抄送",
			link: "/portal/approvals/i-1",
		});
		expect(mocks.writeInboxBatch).toHaveBeenCalledTimes(1);
		expect(mocks.writeInbox).not.toHaveBeenCalled();
	});

	it("结果通知标题带结果文案", async () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		await queueNotification(session, {
			kind: "result",
			userIds: ["u-1"],
			title: "测试单据审批结束",
			link: "/portal/approvals/i-1",
			result: "approved",
		});
		const items = mocks.writeInboxBatch.mock.calls[0]?.[0] as Array<{
			title: string;
		}>;
		expect(items[0]?.title).toBe("测试单据审批结束：已通过");
	});

	it("外部任务通知只入队、不写站内信", async () => {
		const { tx } = makeTx();
		const session = makeSession(tx);
		await queueNotification(session, {
			kind: "externalTask",
			instanceId: "i-1",
			taskId: "t-1",
			nodeId: "approve_1",
			externalId: "ext-1",
			title: "待审批",
		});
		expect(mocks.writeInbox).not.toHaveBeenCalled();
		expect(mocks.writeInboxBatch).not.toHaveBeenCalled();
		expect(session.outbox).toHaveLength(1);
	});
});

describe("insertRecord", () => {
	it("缺省字段回落会话上下文，进入序号缺省为 1", async () => {
		const { tx, inserts } = makeTx();
		const session = makeSession(tx);
		await insertRecord(session, { action: "approve", comment: "同意" });
		const values = inserts[0]?.values as Record<string, unknown>;
		expect(values.action).toBe("approve");
		expect(values.round).toBe(1);
		expect(values.entrySeq).toBe(1);
		expect(values.actorId).toBe("44444444-4444-4444-8444-444444444444");
		expect(values.actorKind).toBe("client");
		expect(values.nodeId).toBeNull();
	});
});

describe("cancelTasks / cancelAllPendingTasks", () => {
	it("空任务列表不写库", async () => {
		const { tx, updates } = makeTx();
		await cancelTasks(makeSession(tx), []);
		expect(updates).toHaveLength(0);
		expect(mocks.dismissApprovalTodos).not.toHaveBeenCalled();
	});

	it("取消任务同时关闭待办", async () => {
		const { tx, updates } = makeTx();
		await cancelTasks(makeSession(tx), ["t-1"]);
		const values = updates[0]?.values as Record<string, unknown>;
		expect(values.status).toBe("canceled");
		expect(mocks.dismissApprovalTodos).toHaveBeenCalledWith(
			["t-1"],
			expect.anything(),
		);
	});

	it("批量取消按查询结果逐条取消", async () => {
		const { tx, updates } = makeTx([{ id: "t-1" }, { id: "t-2" }]);
		await cancelAllPendingTasks(makeSession(tx));
		expect(updates).toHaveLength(1);
		expect(mocks.dismissApprovalTodos).toHaveBeenCalledWith(
			["t-1", "t-2"],
			expect.anything(),
		);
	});
});

describe("finishInstance", () => {
	it("置终态、取消令牌并通知发起人", async () => {
		const { tx, updates } = makeTx();
		const session = makeSession(tx);
		await finishInstance(session, "approved");
		const values = updates[0]?.values as Record<string, unknown>;
		expect(values.status).toBe("finished");
		expect(mocks.cancelWaitingTokens).toHaveBeenCalledTimes(1);
		expect(session.instance.status).toBe("finished");
		expect(session.outbox.some((item) => item.kind === "result")).toBe(true);
	});

	it("已终态的实例不重复收尾", async () => {
		const { tx, updates } = makeTx();
		const session = makeSession(tx, { status: "finished", result: "approved" });
		await finishInstance(session, "approved");
		expect(updates).toHaveLength(0);
		expect(mocks.cancelWaitingTokens).not.toHaveBeenCalled();
	});
});

describe("setNodeRun / skipNode", () => {
	it("pending 不写完成时间，重复进入走 upsert", async () => {
		const { tx, inserts } = makeTx();
		await setNodeRun(makeSession(tx), "approve_1", 2, "pending");
		const values = inserts[0]?.values as Record<string, unknown>;
		expect(values.finishedAt).toBeNull();
		expect(values.entrySeq).toBe(2);
	});

	it("跳过节点写运行态与跳过记录", async () => {
		const { tx, inserts } = makeTx();
		const session = makeSession(tx);
		await skipNode(
			session,
			{
				kind: "approve",
				id: "approve_1",
				name: "审批",
				position: { x: 0, y: 0 },
				approver: [{ type: "submitter" }],
				mode: "single",
			},
			1,
			"审批人恰为发起人",
		);
		const runValues = inserts[0]?.values as Record<string, unknown>;
		const recordValues = inserts[1]?.values as Record<string, unknown>;
		expect(runValues.status).toBe("skipped");
		expect(runValues.skipReason).toBe("审批人恰为发起人");
		expect(recordValues.action).toBe("skip");
	});
});

describe("resolveDelayDueAt", () => {
	it("固定时长交给工作日历换算", async () => {
		const { tx } = makeTx();
		const due = await resolveDelayDueAt(
			{
				kind: "delay",
				id: "delay_1",
				name: "延时",
				position: { x: 0, y: 0 },
				hours: 8,
			},
			makeSession(tx),
		);
		expect(mocks.resolveApprovalDueAt).toHaveBeenCalledWith(8, undefined);
		expect(due.toISOString()).toBe("2026-01-01T08:00:00.000Z");
	});

	it("截止表达式不可解析时报错并带上节点名", async () => {
		const { tx } = makeTx();
		await expect(
			resolveDelayDueAt(
				{
					kind: "delay",
					id: "delay_1",
					name: "延时",
					position: { x: 0, y: 0 },
					until: "amount +",
				},
				makeSession(tx),
			),
		).rejects.toThrow(/延时节点「延时」/);
	});
});

describe("enterCcNode", () => {
	it("按解析结果建已完成任务、写运行态与通知", async () => {
		mocks.resolveApprovers.mockResolvedValue({
			userIds: ["u-1"],
			externalIds: [],
		});
		const { tx, inserts } = makeTx();
		const session = makeSession(tx);
		await enterCcNode(
			session,
			{
				kind: "cc",
				id: "cc_1",
				name: "抄送",
				position: { x: 0, y: 0 },
				recipients: [{ type: "submitter" }],
			},
			1,
		);
		const taskValues = inserts[0]?.values as Record<string, unknown>;
		expect(taskValues.kind).toBe("cc");
		expect(taskValues.status).toBe("done");
		expect(session.outbox.some((item) => item.kind === "cc")).toBe(true);
	});
});

describe("createApproveTasks", () => {
	const approveNode = {
		kind: "approve" as const,
		id: "approve_1",
		name: "审批",
		position: { x: 0, y: 0 },
		approver: [{ type: "submitter" as const }],
		mode: "single" as const,
	};

	it("返回真正创建的任务数", async () => {
		// returning() 返回插入行即视为创建成功
		const { tx } = makeTx([{ id: "t-1" }]);
		const created = await createApproveTasks(
			makeSession(tx),
			approveNode,
			1,
			["u-1"],
			[],
		);
		expect(created).toBe(1);
		expect(mocks.createTodo).toHaveBeenCalledTimes(1);
	});

	it("唯一键冲突（返回空行）时不计入创建数", async () => {
		const { tx } = makeTx([]);
		const created = await createApproveTasks(
			makeSession(tx),
			approveNode,
			1,
			["u-1"],
			["ext-1"],
		);
		expect(created).toBe(0);
		expect(mocks.createTodo).not.toHaveBeenCalled();
	});
});
