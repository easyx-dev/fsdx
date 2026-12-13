/**
 * 自动化执行：递归深度上限与动作失败隔离
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRows, mockDb, mockNotifyMany, mockCreateTodo, mockLogOperation } =
	vi.hoisted(() => {
		const rows = vi.fn().mockResolvedValue([]);
		const chain: any = {
			from: vi.fn(() => chain),
			where: vi.fn(() => chain),
			orderBy: vi.fn(() => chain),
			limit: vi.fn(() => chain),
		};
		Object.defineProperty(chain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				rows().then(onFulfilled),
		});
		return {
			mockRows: rows,
			mockNotifyMany: vi.fn(),
			mockCreateTodo: vi.fn(),
			mockLogOperation: vi.fn(),
			mockDb: {
				select: vi.fn(() => chain),
				insert: vi.fn(() => ({
					values: vi.fn(() => ({ returning: vi.fn() })),
				})),
				update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
			},
		};
	});

vi.mock("#/db/index", () => ({ db: mockDb }));
vi.mock("#/services/notify/notify.server", () => ({
	notifyMany: mockNotifyMany,
}));
vi.mock("#/services/todo/todo.server", () => ({
	createTodo: mockCreateTodo,
	listDueTodos: vi.fn(),
	listTodosByInstance: vi.fn(),
	setTodoStatusByAdmin: vi.fn(),
}));
vi.mock("#/shared-services/operation-log/operation-log.server", () => ({
	logOperation: mockLogOperation,
}));
vi.mock("#/shared-services/external-observability", () => ({
	externalFetch: vi.fn(),
}));

import type { FormSchema } from "@fsdx/form-engine/schema";
import { runAutomations } from "#/services/form-engine/form-automation.server";

const schema: FormSchema = {
	version: 1,
	ownerFieldKey: "assignee",
	fields: [
		{ key: "title", type: "text", label: "标题" },
		{
			key: "assignee",
			type: "reference",
			label: "负责人",
			reference: { source: "user" },
		},
	],
};

/** 构造一个实例记录（服务层只读 data / id / submitterId） */
function instance(data: Record<string, unknown>) {
	return {
		id: "11111111-1111-1111-1111-111111111111",
		definitionId: "22222222-2222-2222-2222-222222222222",
		definitionVersion: 1,
		schemaSnapshot: schema,
		data,
		refSnapshot: null,
		status: "submitted" as const,
		submitterId: "33333333-3333-3333-3333-333333333333",
		submitterKind: "client" as const,
		submittedAt: new Date(),
		aiPending: false,
		createdAt: new Date(),
		updatedAt: new Date(),
	};
}

const automation = {
	id: "44444444-4444-4444-4444-444444444444",
	definitionId: "22222222-2222-2222-2222-222222222222",
	name: "测试自动化",
	trigger: "on_create" as const,
	triggerFields: null,
	condition: null,
	cron: null,
	actions: [
		{ type: "notify" as const, config: { userIds: ["u1"], title: "通知" } },
		{ type: "assign" as const, config: { userIds: ["u2"], title: "任务" } },
	],
	isEnabled: true,
	createdAt: new Date(),
	updatedAt: new Date(),
	deletedAt: null,
};

const actor = { userId: "admin-1", roleIds: [], isRoot: true };

describe("runAutomations", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockRows.mockResolvedValue([]);
	});

	it("超过递归深度上限时直接返回空并留审计", async () => {
		const result = await runAutomations({
			definitionId: automation.definitionId,
			schema,
			instance: instance({ title: "x" }) as never,
			trigger: "on_create",
			actor,
			depth: 4,
		});
		expect(result).toEqual([]);
		expect(mockLogOperation).toHaveBeenCalledWith(
			expect.objectContaining({ action: "automation_depth_exceeded" }),
		);
		// 深度超限时不应查询自动化配置
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("单个动作失败不影响后续动作（失败隔离）", async () => {
		mockRows.mockResolvedValue([automation]);
		mockNotifyMany.mockRejectedValue(new Error("渠道全失败"));
		mockCreateTodo.mockResolvedValue({ id: "todo-1" });

		const result = await runAutomations({
			definitionId: automation.definitionId,
			schema,
			instance: instance({ title: "x" }) as never,
			trigger: "on_create",
			actor,
		});

		expect(result).toHaveLength(1);
		const actions = result[0].actions;
		expect(actions[0]).toMatchObject({ type: "notify", ok: false });
		expect(actions[0].message).toContain("渠道全失败");
		expect(actions[1]).toMatchObject({ type: "assign", ok: true });
		expect(mockCreateTodo).toHaveBeenCalledTimes(1);
	});

	it("on_update 未命中监听字段时跳过", async () => {
		mockRows.mockResolvedValue([
			{ ...automation, trigger: "on_update", triggerFields: ["amount"] },
		]);

		const result = await runAutomations({
			definitionId: automation.definitionId,
			schema,
			instance: instance({ title: "x" }) as never,
			trigger: "on_update",
			changedFields: ["title"],
			actor,
		});

		expect(result).toEqual([]);
		expect(mockNotifyMany).not.toHaveBeenCalled();
	});
});
