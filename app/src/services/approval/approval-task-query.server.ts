/**
 * 审批任务的查询：我的待处理任务与开放 API 的任务列表
 */

import { and, desc, eq, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	type ApprovalTaskStatus,
	approvalInstance,
	approvalTask,
} from "#/db/schema";
import { paginationOffset } from "#/shared-services/query/query-utils.server";
import { approvalTaskLink } from "./approval.constants";

/** 我待处理的任务（处理页载入时定位 currentTask） */
export async function getMyPendingApprovalTask(input: {
	taskId: string;
	userId: string;
}) {
	const [task] = await db
		.select()
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.id, input.taskId),
				eq(approvalTask.assigneeId, input.userId),
			),
		)
		.limit(1);
	return task ?? null;
}

/** 用户令牌：本人名下待处理的审批任务（开放 API 用，只含对外必要字段） */
export async function listPendingApprovalTasksForUser(userId: string) {
	const rows = await db
		.select({
			id: approvalTask.id,
			instanceId: approvalTask.instanceId,
			nodeId: approvalTask.nodeId,
			dueAt: approvalTask.dueAt,
			title: approvalInstance.subjectTitle,
			subjectType: approvalInstance.subjectType,
			subjectId: approvalInstance.subjectId,
		})
		.from(approvalTask)
		.innerJoin(
			approvalInstance,
			eq(approvalInstance.id, approvalTask.instanceId),
		)
		.where(
			and(
				eq(approvalTask.assigneeId, userId),
				eq(approvalTask.kind, "approve"),
				eq(approvalTask.status, "pending"),
			),
		)
		.orderBy(desc(approvalTask.createdAt))
		.limit(200);
	return rows.map((row) => ({
		...row,
		dueAt: row.dueAt ? row.dueAt.toISOString() : null,
		link: approvalTaskLink(row.instanceId, row.id),
	}));
}

/** 应用令牌：全量任务列表（可按状态 / 审批人 / 单据 / 外部审批人过滤） */
export async function listApprovalTasksForAdmin(params: {
	status?: ApprovalTaskStatus;
	assigneeId?: string;
	instanceId?: string;
	externalId?: string;
	page?: number;
	pageSize?: number;
}) {
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const conditions = [
		params.status ? eq(approvalTask.status, params.status) : undefined,
		params.assigneeId
			? eq(approvalTask.assigneeId, params.assigneeId)
			: undefined,
		params.instanceId
			? eq(approvalTask.instanceId, params.instanceId)
			: undefined,
		params.externalId
			? sql`${approvalTask.assigneeExternal}->>'externalId' = ${params.externalId}`
			: undefined,
	].filter((condition): condition is NonNullable<typeof condition> =>
		Boolean(condition),
	);
	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const rows = await db
		.select({
			id: approvalTask.id,
			instanceId: approvalTask.instanceId,
			nodeId: approvalTask.nodeId,
			kind: approvalTask.kind,
			status: approvalTask.status,
			decision: approvalTask.decision,
			assigneeId: approvalTask.assigneeId,
			assigneeExternal: approvalTask.assigneeExternal,
			dueAt: approvalTask.dueAt,
			completedAt: approvalTask.completedAt,
			title: approvalInstance.subjectTitle,
			subjectType: approvalInstance.subjectType,
			subjectId: approvalInstance.subjectId,
		})
		.from(approvalTask)
		.innerJoin(
			approvalInstance,
			eq(approvalInstance.id, approvalTask.instanceId),
		)
		.where(where)
		.orderBy(desc(approvalTask.createdAt))
		.limit(pageSize)
		.offset(paginationOffset(page, pageSize));

	const total = await db.$count(
		db.select({ id: approvalTask.id }).from(approvalTask).where(where),
	);
	return {
		records: rows.map((row) => ({
			...row,
			dueAt: row.dueAt ? row.dueAt.toISOString() : null,
			completedAt: row.completedAt ? row.completedAt.toISOString() : null,
			link: approvalTaskLink(row.instanceId, row.id),
		})),
		total,
		page,
		pageSize,
	};
}
