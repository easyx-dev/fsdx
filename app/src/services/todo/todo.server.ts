/**
 * 通用待办：生成、查询、完成与到期扫描
 *
 * 与审批无关：来源包括负责人字段变更（assign）、我的草稿（draft）、
 * 自动化指派（automation）、管理端派发（manual），并预留 approval。
 * 接审批时只需新增一个 source 写入方，工作台与组件无需改动。
 */

import {
	type FormSchema,
	type JsonValue,
	toRefIdList,
} from "@fsdx/form-engine/schema";
import { and, asc, eq, inArray, lte } from "drizzle-orm";
import { type Db, db, type Tx } from "#/db/index";
import { todoItem } from "#/db/schema";
import {
	executePaginatedQuery,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";

/** 待办记录 */
export type TodoRecord = typeof todoItem.$inferSelect;

/** 新建待办入参 */
export interface CreateTodoInput {
	source: TodoRecord["source"];
	assigneeId: string;
	definitionId?: string;
	instanceId?: string;
	/** 审批任务 id：同一实例同人多节点时定位具体任务 */
	approvalTaskId?: string;
	/** 跳转地址（优先于按 instanceId 推断） */
	link?: string;
	title: string;
	dueAt?: Date;
}

/** 新建待办（executor 可传事务，保证与调用方的任务写入同事务） */
export async function createTodo(
	input: CreateTodoInput,
	executor: Db | Tx = db,
): Promise<TodoRecord> {
	const [created] = await executor
		.insert(todoItem)
		.values({
			source: input.source,
			assigneeId: input.assigneeId,
			definitionId: input.definitionId,
			instanceId: input.instanceId,
			approvalTaskId: input.approvalTaskId,
			link: input.link,
			title: input.title,
			dueAt: input.dueAt,
		})
		.returning();
	return created;
}

/** 审批任务失效（跳过 / 撤回 / 终止）时关闭对应待办 */
export async function dismissApprovalTodos(
	approvalTaskIds: string[],
	executor: Db | Tx = db,
): Promise<void> {
	if (approvalTaskIds.length === 0) return;
	await executor
		.update(todoItem)
		.set({ status: "dismissed", updatedAt: new Date() })
		.where(
			and(
				inArray(todoItem.approvalTaskId, approvalTaskIds),
				eq(todoItem.status, "pending"),
			),
		);
}

/** 审批任务完成时置待办为已完成 */
export async function completeApprovalTodos(
	approvalTaskIds: string[],
	executor: Db | Tx = db,
): Promise<void> {
	if (approvalTaskIds.length === 0) return;
	await executor
		.update(todoItem)
		.set({
			status: "done",
			completedAt: new Date(),
			updatedAt: new Date(),
		})
		.where(
			and(
				inArray(todoItem.approvalTaskId, approvalTaskIds),
				eq(todoItem.status, "pending"),
			),
		);
}

/**
 * 按负责人生成/同步待办
 *
 * 语义：同一实例的 assign 类待办只保留一条，负责人变化时更新归属人与标题，
 * 负责人被清空时移除待办。这样反复编辑不会堆积重复待办。
 */
export async function syncOwnerTodos(args: {
	definitionId: string;
	instanceId: string;
	schema: FormSchema;
	data: Record<string, JsonValue>;
	/** 实例标题（取 titleFieldKey 的值，缺省用实例 id 前 8 位） */
	title?: string;
}): Promise<void> {
	const ownerField = args.schema.ownerFieldKey;
	if (!ownerField) return;

	const ownerIds = toRefIdList(args.data[ownerField]);
	const title =
		args.title ??
		(args.schema.titleFieldKey
			? String(args.data[args.schema.titleFieldKey] ?? "")
			: "") ??
		"";

	// 清理不再属于任何负责人的待办
	const existing = await db
		.select({ id: todoItem.id, assigneeId: todoItem.assigneeId })
		.from(todoItem)
		.where(
			and(
				eq(todoItem.instanceId, args.instanceId),
				eq(todoItem.source, "assign"),
			),
		);
	const stale = existing.filter((row) => !ownerIds.includes(row.assigneeId));
	if (stale.length > 0) {
		await db.delete(todoItem).where(
			inArray(
				todoItem.id,
				stale.map((row) => row.id),
			),
		);
	}

	const existingAssignees = new Set(existing.map((row) => row.assigneeId));
	const toCreate = ownerIds.filter(
		(ownerId) => !existingAssignees.has(ownerId),
	);
	if (toCreate.length > 0) {
		await db.insert(todoItem).values(
			toCreate.map((assigneeId) => ({
				source: "assign" as const,
				assigneeId,
				definitionId: args.definitionId,
				instanceId: args.instanceId,
				title: title || `待处理表单 ${args.instanceId.slice(0, 8)}`,
			})),
		);
	}
}

/** 到期未完成的待办（定时催办扫描用） */
export async function listDueTodos(
	now: Date = new Date(),
	limit = 200,
): Promise<TodoRecord[]> {
	return db
		.select()
		.from(todoItem)
		.where(and(eq(todoItem.status, "pending"), lte(todoItem.dueAt, now)))
		.orderBy(asc(todoItem.dueAt))
		.limit(limit);
}

/** 实例的所有待办（详情页展示） */
export async function listTodosByInstance(
	instanceId: string,
): Promise<TodoRecord[]> {
	return db
		.select()
		.from(todoItem)
		.where(eq(todoItem.instanceId, instanceId))
		.orderBy(asc(todoItem.createdAt));
}

/** 删除某实例下的自动生成待办（实例被删除/撤回时调用） */
export async function clearInstanceTodos(instanceId: string): Promise<void> {
	await db
		.delete(todoItem)
		.where(
			and(
				eq(todoItem.instanceId, instanceId),
				inArray(todoItem.source, ["assign", "automation", "draft"]),
			),
		);
}

/** 管理端列表：可按归属人与状态筛选（管理员视角，不做归属校验） */
export async function listTodosForAdmin(params: {
	assigneeId?: string;
	status?: TodoRecord["status"];
	page?: number;
	pageSize?: number;
}) {
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const conditions = [
		params.assigneeId ? eq(todoItem.assigneeId, params.assigneeId) : undefined,
		params.status ? eq(todoItem.status, params.status) : undefined,
	].filter((condition): condition is NonNullable<typeof condition> =>
		Boolean(condition),
	);
	const where = conditions.length > 0 ? and(...conditions) : undefined;

	return executePaginatedQuery(
		db
			.select()
			.from(todoItem)
			.where(where)
			.orderBy(asc(todoItem.status), asc(todoItem.createdAt))
			.limit(pageSize)
			.offset(paginationOffset(page, pageSize)),
		db.$count(db.select().from(todoItem).where(where)),
		page,
		pageSize,
	);
}

/** 管理端派发待办（source=manual） */
export async function createManualTodo(input: {
	assigneeId: string;
	title: string;
	definitionId?: string;
	instanceId?: string;
	dueAt?: Date;
}): Promise<TodoRecord> {
	return createTodo({
		source: "manual",
		assigneeId: input.assigneeId,
		definitionId: input.definitionId,
		instanceId: input.instanceId,
		title: input.title,
		dueAt: input.dueAt,
	});
}

/** 管理端设置待办状态（无归属校验） */
export async function setTodoStatusByAdmin(
	id: string,
	status: "done" | "dismissed",
): Promise<TodoRecord> {
	const [updated] = await db
		.update(todoItem)
		.set({ status, completedAt: new Date(), updatedAt: new Date() })
		.where(eq(todoItem.id, id))
		.returning();
	if (!updated) throw new Error("待办不存在");
	return updated;
}

/** 员工侧待办列表：强制按本人过滤（不接受跨人查询） */
export async function listTodosForClient(params: {
	assigneeId: string;
	status?: TodoRecord["status"];
	page?: number;
	pageSize?: number;
}) {
	return listTodosForAdmin({
		assigneeId: params.assigneeId,
		status: params.status,
		page: params.page,
		pageSize: params.pageSize,
	});
}

/** 员工侧处理自己的待办：归属与状态双重校验，越权一律拒绝 */
export async function setTodoStatusForClient(
	id: string,
	assigneeId: string,
	status: "done" | "dismissed",
): Promise<TodoRecord> {
	const [existing] = await db
		.select()
		.from(todoItem)
		.where(and(eq(todoItem.id, id), eq(todoItem.assigneeId, assigneeId)))
		.limit(1);
	if (!existing) throw new Error("待办不存在或不属于当前用户");
	if (existing.status !== "pending") throw new Error("该待办已处理");
	const [updated] = await db
		.update(todoItem)
		.set({ status, completedAt: new Date(), updatedAt: new Date() })
		.where(eq(todoItem.id, id))
		.returning();
	return updated;
}
