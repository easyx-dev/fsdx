/**
 * 外部审批人视角的审批访问：任务拉取、单据查询与撤回
 *
 * 权限边界：外部审批人只能看到自己发起 / 名下任务的单据；应用令牌调用时跳过凭证归属校验。
 * 令牌类型与开放 API 命名空间的约束见 docs/external-access.md。
 */

import { and, desc, eq } from "drizzle-orm";
import { db, withTransaction } from "#/db/index";
import { approvalInstance, approvalTask } from "#/db/schema";
import { approvalTaskLink } from "./approval.constants";
import {
	buildEngineSession,
	finishInstance,
	insertRecord,
} from "./approval-engine.server";
import {
	getApprovalInstanceRow,
	listActiveNodeIds,
	parseFlowSnapshot,
	syncApprovalOutcomeForInstance,
} from "./approval-instance.server";

/** 外部审批人名下的待处理任务（限定该 API 凭证创建的单据） */
export async function listExternalApprovalTasks(
	externalId: string,
	clientId: string,
) {
	const rows = await db
		.select({
			id: approvalTask.id,
			instanceId: approvalTask.instanceId,
			nodeId: approvalTask.nodeId,
			dueAt: approvalTask.dueAt,
			status: approvalTask.status,
			assigneeExternal: approvalTask.assigneeExternal,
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
				eq(approvalTask.status, "pending"),
				eq(approvalTask.kind, "approve"),
				eq(approvalInstance.callbackClientId, clientId),
			),
		)
		.orderBy(desc(approvalTask.createdAt))
		.limit(200);

	return rows
		.filter((row) => row.assigneeExternal?.externalId === externalId)
		.map((row) => ({
			id: row.id,
			instanceId: row.instanceId,
			nodeId: row.nodeId,
			title: row.title,
			subjectType: row.subjectType,
			subjectId: row.subjectId,
			dueAt: row.dueAt ? row.dueAt.toISOString() : null,
			link: approvalTaskLink(row.instanceId, row.id),
		}));
}

/** 访问校验：发起方或该单据任一任务的外部审批人 */
async function assertExternalAccess(
	instance: typeof approvalInstance.$inferSelect,
	externalId: string,
	clientId: string,
): Promise<void> {
	if (instance.callbackClientId !== clientId) {
		throw new Error("无权访问该审批单据");
	}
	if (instance.submitterExternal?.externalId === externalId) return;
	const tasks = await db
		.select({ assigneeExternal: approvalTask.assigneeExternal })
		.from(approvalTask)
		.where(eq(approvalTask.instanceId, instance.id));
	if (tasks.some((task) => task.assigneeExternal?.externalId === externalId)) {
		return;
	}
	throw new Error("无权访问该审批单据");
}

/** 外部单据详情：只返回对外必要字段 */
export async function getExternalApprovalView(input: {
	instanceId: string;
	externalId: string;
	clientId: string;
}) {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	await assertExternalAccess(instance, input.externalId, input.clientId);
	const activeNodeIds = await listActiveNodeIds(instance.id, instance.round);
	const tasks = await db
		.select({
			id: approvalTask.id,
			nodeId: approvalTask.nodeId,
			status: approvalTask.status,
			decision: approvalTask.decision,
			assigneeExternal: approvalTask.assigneeExternal,
			dueAt: approvalTask.dueAt,
			completedAt: approvalTask.completedAt,
		})
		.from(approvalTask)
		.where(eq(approvalTask.instanceId, instance.id));
	return {
		id: instance.id,
		subjectType: instance.subjectType,
		subjectId: instance.subjectId,
		title: instance.subjectTitle,
		status: instance.status,
		result: instance.result,
		round: instance.round,
		currentNodeId: activeNodeIds[0] ?? null,
		activeNodeIds,
		submittedAt: instance.submittedAt,
		completedAt: instance.completedAt,
		tasks: tasks.map((task) => ({
			...task,
			dueAt: task.dueAt ? task.dueAt.toISOString() : null,
			completedAt: task.completedAt ? task.completedAt.toISOString() : null,
			link: approvalTaskLink(instance.id, task.id),
		})),
	};
}

/** 外部系统撤回：仅发起方、且本轮没有已处理节点 */
export async function withdrawExternalApproval(input: {
	instanceId: string;
	externalId: string;
	clientId: string;
	comment?: string;
	/** 应用令牌调用：跳过凭证归属校验（应用令牌等价管理员） */
	skipClientCheck?: boolean;
}): Promise<void> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (!input.skipClientCheck) {
		await assertExternalAccess(instance, input.externalId, input.clientId);
	}
	if (instance.status !== "running") throw new Error("该单据已结束");
	if (instance.submitterExternal?.externalId !== input.externalId) {
		throw new Error("只有发起方可以撤回");
	}
	const [handled] = await db
		.select({ id: approvalTask.id })
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.instanceId, instance.id),
				eq(approvalTask.round, instance.round),
				eq(approvalTask.kind, "approve"),
				eq(approvalTask.status, "done"),
			),
		)
		.limit(1);
	if (handled) throw new Error("已有节点处理，不能撤回");

	await withTransaction(async (tx) => {
		const session = buildEngineSession({
			tx,
			instance,
			flow: parseFlowSnapshot(instance.flowSnapshot),
			actorKind: "external",
			actorId: null,
			actorName: instance.submitterExternal?.name ?? input.externalId,
		});
		await insertRecord(session, {
			action: "withdraw",
			comment: input.comment,
		});
		await finishInstance(session, "withdrawn");
	});
	await syncApprovalOutcomeForInstance(instance.id);
}
