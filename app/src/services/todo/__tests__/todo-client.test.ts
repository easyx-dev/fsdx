/**
 * 员工侧待办：归属校验与状态流转（越权一律拒绝）
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRows, mockReturning, mockCount, mockDb } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const selectChain: any = {
		from: vi.fn(() => selectChain),
		where: vi.fn(() => selectChain),
		orderBy: vi.fn(() => selectChain),
		limit: vi.fn(() => selectChain),
		offset: vi.fn(() => selectChain),
	};
	Object.defineProperty(selectChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});
	const count = vi.fn().mockResolvedValue(0);
	const returning = vi.fn();
	const db = {
		select: vi.fn(() => selectChain),
		update: vi.fn(() => ({
			set: vi.fn(() => ({
				where: vi.fn(() => ({ returning })),
			})),
		})),
		$count: count,
	};
	return {
		mockRows: rows,
		mockReturning: returning,
		mockCount: count,
		mockDb: db,
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));

import {
	listTodosForClient,
	setTodoStatusForClient,
} from "#/services/todo/todo.server";

const pending = {
	id: "todo-1",
	assigneeId: "u-me",
	title: "报销待审",
	status: "pending" as const,
};

describe("setTodoStatusForClient", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("他人待办不可操作", async () => {
		mockRows.mockResolvedValue([]);
		await expect(
			setTodoStatusForClient("todo-1", "u-me", "done"),
		).rejects.toThrow(/不属于当前用户/);
	});

	it("已处理的待办不可重复处理", async () => {
		mockRows.mockResolvedValue([{ ...pending, status: "done" }]);
		await expect(
			setTodoStatusForClient("todo-1", "u-me", "done"),
		).rejects.toThrow(/已处理/);
	});

	it("本人待办可标记完成", async () => {
		mockRows.mockResolvedValue([pending]);
		mockReturning.mockResolvedValue([{ ...pending, status: "done" }]);
		const result = await setTodoStatusForClient("todo-1", "u-me", "done");
		expect(result.status).toBe("done");
	});
});

describe("listTodosForClient", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([pending]);
		mockCount.mockResolvedValue(1);
	});

	it("按本人过滤并返回分页结果", async () => {
		const result = await listTodosForClient({
			assigneeId: "u-me",
			status: "pending",
			page: 1,
			pageSize: 20,
		});
		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
		expect(result.page).toBe(1);
	});
});
