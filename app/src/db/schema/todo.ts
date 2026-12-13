/**
 * 通用待办表
 *
 * 不与审批耦合：来源包括负责人字段变更、自动化指派、管理端手动派发，
 * 并预留 approval —— 将来接审批只需新增一个写入方，工作台与组件无需改动。
 *
 * 表格筛选与催办路径：按 (assignee_id, status) 取「我的待办」，
 * due_at 由定时任务扫描过期项发催办。
 */
import { index, pgTable, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { approvalTask } from "./approval";
import { clientUser } from "./client-user";
import { pk, timestamps } from "./columns";
import { formDefinition } from "./form-definition";
import { formInstance } from "./form-instance";

/** 待办来源 */
export type TodoSource =
	| "assign"
	| "draft"
	| "automation"
	| "manual"
	| "approval";

/** 待办状态 */
export type TodoStatus = "pending" | "done" | "dismissed";

export const todoItem = pgTable(
	"todo_item",
	{
		...pk(),
		source: varchar("source", { length: 16 }).$type<TodoSource>().notNull(),
		/** 待办归属人（客户端用户） */
		assigneeId: uuid("assignee_id")
			.references(() => clientUser.id)
			.notNull(),
		/** 所属表单定义（跳转到处理页需要） */
		definitionId: uuid("definition_id").references(() => formDefinition.id),
		/** 关联实例（草稿/指派通常有；纯任务型待办可为空） */
		instanceId: uuid("instance_id").references(() => formInstance.id),
		/** 审批任务（source=approval 时指向具体任务，同一实例同人多节点靠它定位） */
		approvalTaskId: uuid("approval_task_id").references(() => approvalTask.id),
		/** 跳转地址：优先于按 instanceId 推断，覆盖审批与外部主体等场景 */
		link: varchar("link", { length: 500 }),
		title: varchar("title", { length: 200 }).notNull(),
		/** 截止时间：到期由定时任务催办 */
		dueAt: timestamp("due_at", { withTimezone: true }),
		status: varchar("status", { length: 16 })
			.$type<TodoStatus>()
			.default("pending")
			.notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		...timestamps(),
	},
	(table) => [
		// 「我的待办」主查询路径
		index("idx_todo_item_assignee_status").on(table.assigneeId, table.status),
		index("idx_todo_item_instance").on(table.instanceId),
		index("idx_todo_item_approval_task").on(table.approvalTaskId),
		// 到期催办：只扫未完成的
		index("idx_todo_item_due").on(table.dueAt),
	],
);
