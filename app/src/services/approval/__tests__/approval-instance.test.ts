/**
 * 审批摘要：记录详情页只对参与人返回流程进度与实际审批人
 *
 * 覆盖无单据、无权限与正常三种边界；数据库查询按顺序出队模拟。
 */
import { createEmptyFlow } from "@fsdx/approval/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, mockDb, mockBriefs } = vi.hoisted(() => {
	const queue: unknown[][] = [];
	const chain: Record<string, unknown> = {};
	for (const method of [
		"from",
		"leftJoin",
		"where",
		"limit",
		"orderBy",
		"offset",
	]) {
		chain[method] = vi.fn(() => chain);
	}
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			Promise.resolve(queue.shift() ?? []).then(onFulfilled),
	});
	return {
		selectQueue: queue,
		mockDb: { select: vi.fn(() => chain) },
		mockBriefs: vi.fn(),
	};
});

vi.mock("#/db/index", () => ({ db: mockDb, withTransaction: vi.fn() }));
vi.mock("#/services/client-user/client-user.server", () => ({
	getClientUserBriefs: mockBriefs,
}));
vi.mock("#/services/form-engine/form-permission.server", () => ({
	resolveFieldAccessMap: vi.fn(async () => ({})),
}));

import {
	getApprovalSummariesForSubject,
	resubmitApprovalInstance,
	startApprovalInstance,
} from "../approval-instance.server";

const INSTANCE_ID = "44444444-4444-4444-8444-444444444444";
const SUBJECT_ID = "55555555-5555-4555-8555-555555555555";
const USER_ID = "66666666-6666-4666-8666-666666666666";
const config = createEmptyFlow();

function instance(overrides: Record<string, unknown> = {}) {
	return {
		id: INSTANCE_ID,
		flowId: "77777777-7777-4777-8777-777777777777",
		flowVersion: 1,
		flowSnapshot: config,
		subjectType: "form_instance",
		subjectId: SUBJECT_ID,
		subjectTitle: "测试单据",
		subjectUrl: null,
		baseSnapshot: {},
		currentSnapshot: {},
		subjectRevision: null,
		submitterId: USER_ID,
		submitterKind: "client",
		status: "running",
		result: null,
		currentNodeId: "approve_1",
		round: 1,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		...overrides,
	};
}

describe("getApprovalSummariesForSubject", () => {
	beforeEach(() => {
		selectQueue.length = 0;
		vi.clearAllMocks();
	});

	it("无审批单时返回 null", async () => {
		selectQueue.push([]);
		await expect(
			getApprovalSummariesForSubject({
				subjectType: "form_instance",
				subjectId: SUBJECT_ID,
				userId: USER_ID,
			}),
		).resolves.toEqual([]);
	});

	it("非参与人无权读取摘要", async () => {
		selectQueue.push([instance({ submitterId: "other-user" })]);
		selectQueue.push([instance({ submitterId: "other-user" })]);
		selectQueue.push([]);
		selectQueue.push([]);
		await expect(
			getApprovalSummariesForSubject({
				subjectType: "form_instance",
				subjectId: SUBJECT_ID,
				userId: USER_ID,
			}),
		).resolves.toEqual([]);
	});

	it("发起人可读取流程进度与节点审批人", async () => {
		selectQueue.push([instance()]);
		selectQueue.push([instance()]);
		selectQueue.push([
			{
				id: "task-1",
				nodeId: "approve_1",
				assigneeId: USER_ID,
				kind: "approve",
				status: "pending",
			},
		]);
		selectQueue.push([
			{
				nodeId: "approve_1",
				round: 1,
				entrySeq: 1,
				status: "pending",
			},
		]);
		selectQueue.push([]);
		// 令牌决定「当前节点」：该节点上有等待中的令牌即视为进行中
		selectQueue.push([
			{
				nodeId: "approve_1",
				round: 1,
				entrySeq: 1,
				state: "waiting",
			},
		]);
		mockBriefs.mockResolvedValue({
			[USER_ID]: { username: "张三", isDeleted: false, status: "active" },
		});

		const [result] = await getApprovalSummariesForSubject({
			subjectType: "form_instance",
			subjectId: SUBJECT_ID,
			userId: USER_ID,
		});

		expect(result?.instanceId).toBe(INSTANCE_ID);
		expect(result?.flow).toEqual(config);
		expect(result?.progress.nodeStates.approve_1).toBe("current");
		expect(mockBriefs).toHaveBeenCalledWith([USER_ID], {
			revealContact: false,
		});
		expect(result?.nodeAssignees.approve_1).toEqual(["张三"]);
		expect(result?.myTaskIds).toEqual(["task-1"]);
	});
});

describe("startApprovalInstance", () => {
	beforeEach(() => {
		selectQueue.length = 0;
		vi.clearAllMocks();
	});

	it("相同幂等键直接复用已有实例", async () => {
		selectQueue.push([instance()]);
		const result = await startApprovalInstance({
			subjectType: "form_instance",
			subjectId: SUBJECT_ID,
			submitterKind: "client",
			idempotencyKey: "same-key",
		});
		expect(result?.id).toBe(INSTANCE_ID);
	});

	it("没有绑定流程时返回 null", async () => {
		selectQueue.push([]);
		selectQueue.push([]);
		await expect(
			startApprovalInstance({
				subjectType: "form_instance",
				subjectId: SUBJECT_ID,
				submitterKind: "client",
			}),
		).resolves.toBeNull();
	});
});

describe("resubmitApprovalInstance guards", () => {
	beforeEach(() => {
		selectQueue.length = 0;
		vi.clearAllMocks();
	});

	it("审批中的单据不可重提", async () => {
		selectQueue.push([instance({ status: "running" })]);
		await expect(
			resubmitApprovalInstance({ instanceId: INSTANCE_ID, actorId: USER_ID }),
		).rejects.toThrow("该单据仍在审批中");
	});

	it("非退回/撤回单据不可重提", async () => {
		selectQueue.push([instance({ status: "finished", result: "approved" })]);
		await expect(
			resubmitApprovalInstance({ instanceId: INSTANCE_ID, actorId: USER_ID }),
		).rejects.toThrow("只有被退回或已撤回的单据可以重新提交");
	});

	it("非发起人不可重提", async () => {
		selectQueue.push([instance({ status: "finished", result: "returned" })]);
		await expect(
			resubmitApprovalInstance({ instanceId: INSTANCE_ID, actorId: "other" }),
		).rejects.toThrow("只能重新提交自己发起的单据");
	});
});
