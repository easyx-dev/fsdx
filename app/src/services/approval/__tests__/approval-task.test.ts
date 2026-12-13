/**
 * 审批任务处理的前置守卫：不存在 / 归属 / 已处理 / 必填意见
 *
 * 只覆盖进入事务前的拒绝路径，事务内推进逻辑由端到端脚本验证。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, mockDb } = vi.hoisted(() => {
	const queue: unknown[][] = [];
	const chain: Record<string, unknown> = {};
	for (const method of ["from", "where", "limit", "orderBy"]) {
		chain[method] = vi.fn(() => chain);
	}
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			Promise.resolve(queue.shift() ?? []).then(onFulfilled),
	});
	return {
		selectQueue: queue,
		mockDb: { select: vi.fn(() => chain) },
	};
});

vi.mock("#/db/index", () => ({ db: mockDb, withTransaction: vi.fn() }));

import { decideApprovalTask } from "../approval-task.server";

const TASK_ID = "88888888-8888-4888-8888-888888888888";
const USER_ID = "66666666-6666-4666-8666-666666666666";

function task(overrides: Record<string, unknown> = {}) {
	return {
		id: TASK_ID,
		instanceId: "44444444-4444-4444-8444-444444444444",
		nodeId: "approve_1",
		round: 1,
		assigneeId: USER_ID,
		assigneeExternal: null,
		kind: "approve",
		status: "pending",
		...overrides,
	};
}

describe("decideApprovalTask guards", () => {
	beforeEach(() => {
		selectQueue.length = 0;
		vi.clearAllMocks();
	});

	it("任务不存在时拒绝", async () => {
		selectQueue.push([]);
		await expect(
			decideApprovalTask({
				taskId: TASK_ID,
				action: "approve",
				actorId: USER_ID,
			}),
		).rejects.toThrow("审批任务不存在");
	});

	it("非任务归属人拒绝", async () => {
		selectQueue.push([task({ assigneeId: "other-user" })]);
		await expect(
			decideApprovalTask({
				taskId: TASK_ID,
				action: "approve",
				actorId: USER_ID,
			}),
		).rejects.toThrow("该任务不属于你");
	});

	it("已处理任务拒绝重复操作", async () => {
		selectQueue.push([task({ status: "done" })]);
		await expect(
			decideApprovalTask({
				taskId: TASK_ID,
				action: "approve",
				actorId: USER_ID,
			}),
		).rejects.toThrow("该任务已处理");
	});

	it("驳回必须填写意见", async () => {
		selectQueue.push([task()]);
		await expect(
			decideApprovalTask({
				taskId: TASK_ID,
				action: "reject",
				actorId: USER_ID,
				comment: "  ",
			}),
		).rejects.toThrow("驳回必须填写意见");
	});
});
