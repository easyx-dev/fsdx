/**
 * 审批任务的动作扩展：批量决策、转交 / 撤回转交与加签
 *
 * 这些动作都建立在单条决策与任务台账之上（`decideApprovalTask` 在 approval-task.server.ts），
 * 单独成模块避免主文件同时承载决策状态机与动作编排。
 */

import { flowNodeById } from "@fsdx/approval/schema";
import { and, desc, eq } from "drizzle-orm";
import { db, withTransaction } from "#/db/index";
import { approvalInstance, approvalRecord, approvalTask } from "#/db/schema";
import { getClientUserBriefs } from "#/services/client-user/client-user.server";
import {
	completeApprovalTodos,
	createTodo,
	dismissApprovalTodos,
} from "#/services/todo/todo.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { RejectionError } from "#/utils/error-utils";
import { approvalInstanceLink, approvalTaskLink } from "./approval.constants";
import {
	buildEngineSession,
	insertRecord,
	queueNotification,
} from "./approval-engine.server";
import {
	getApprovalInstanceRow,
	parseFlowSnapshot,
} from "./approval-instance.server";
import { flushApprovalOutbox } from "./approval-notify.server";
import {
	decideApprovalTask,
	insertTaskWithTodo,
	type TaskDecisionAction,
} from "./approval-task.server";

export interface BatchDecideResult {
	taskId: string;
	ok: boolean;
	/** 失败原因（可直接展示给用户） */
	error?: string;
	result?: "pending" | "approve" | "reject" | "returned" | "returned_to";
}

/**
 * 批量处理：按任务逐条决策
 *
 * 不把整批塞进一个事务——每个任务本来就带实例行锁与「抢占式条件更新」，
 * 混进大事务只会扩大锁范围；因此这里逐条提交，并把失败原因原样回给调用方，
 * 让「同一批里部分失败」可解释（如已被他人处理、缺必填意见）。
 */
export async function decideApprovalTasksBatch(input: {
	taskIds: readonly string[];
	action: TaskDecisionAction;
	actorId: string;
	actorName: string;
	comment?: string;
	targetNodeId?: string;
}): Promise<BatchDecideResult[]> {
	const results: BatchDecideResult[] = [];
	for (const taskId of input.taskIds) {
		try {
			const outcome = await decideApprovalTask({
				taskId,
				action: input.action,
				actorId: input.actorId,
				actorName: input.actorName,
				comment: input.comment,
				targetNodeId: input.targetNodeId,
			});
			results.push({ taskId, ok: true, result: outcome.result });
		} catch (error) {
			results.push({
				taskId,
				ok: false,
				error: error instanceof Error ? error.message : "处理失败",
			});
		}
	}
	return results;
}

/** 转交：原任务完成并留痕，新任务落在目标人名下 */
export async function transferApprovalTask(input: {
	taskId: string;
	actorId: string;
	actorName: string;
	targetUserId: string;
	comment?: string;
}): Promise<void> {
	const [task] = await db
		.select()
		.from(approvalTask)
		.where(eq(approvalTask.id, input.taskId))
		.limit(1);
	if (!task) throw new RejectionError("审批任务不存在");
	if (task.assigneeId !== input.actorId)
		throw new RejectionError("只能转交自己的任务");
	if (task.status !== "pending") throw new RejectionError("该任务已处理");

	const instance = await getApprovalInstanceRow(task.instanceId);
	if (instance?.status !== "running") {
		throw new RejectionError("该单据已结束");
	}
	const brief = await getClientUserBriefs([input.targetUserId], {
		revealContact: false,
	});
	const target = brief[input.targetUserId];
	if (!target || target.isDeleted || target.status !== "active") {
		throw new RejectionError("转交目标用户不存在或已停用");
	}

	const flow = parseFlowSnapshot(instance.flowSnapshot);
	const node = flowNodeById(flow, task.nodeId);
	const nodeLabel = node && "name" in node ? node.name : task.nodeId;

	const outbox = await withTransaction(async (tx) => {
		const [locked] = await tx
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, instance.id))
			.for("update");
		if (locked?.status !== "running") {
			throw new RejectionError("该单据已结束");
		}
		if (locked.round !== task.round) {
			throw new RejectionError("该任务属于已结束的轮次");
		}
		const [claimed] = await tx
			.update(approvalTask)
			.set({ status: "done", completedAt: new Date(), updatedAt: new Date() })
			.where(
				and(eq(approvalTask.id, task.id), eq(approvalTask.status, "pending")),
			)
			.returning();
		if (!claimed) throw new RejectionError("该任务已处理");

		const session = buildEngineSession({
			tx,
			instance: locked,
			flow,
			actorKind: "client",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await completeApprovalTodos([task.id], tx);
		await insertRecord(session, {
			action: "transfer",
			nodeId: task.nodeId,
			taskId: task.id,
			comment: input.comment,
			targetUserId: input.targetUserId,
		});
		await insertTaskWithTodo(session, {
			nodeId: task.nodeId,
			entrySeq: task.entrySeq,
			assigneeId: input.targetUserId,
			dueAt: task.dueAt,
			autoDecide: task.autoDecide,
		});
		return session.outbox;
	});

	await flushApprovalOutbox(outbox);
	logCrud(
		{ id: input.actorId, username: input.actorName },
		"approval",
		"transfer",
		{ id: instance.id, name: `${instance.subjectTitle} · ${nodeLabel}` },
		{ targetType: "approval_instance", operatorType: "client" },
	);
}

/**
 * 撤回转交：把转交出去的任务收回到原审批人名下
 *
 * 只在「转交后的任务还没被处理」时允许，收回后原任务恢复为待处理、待办重建；
 * 两条任务始终属于同一次节点激活（同 entrySeq），因此节点应完成人数不变。
 */
export async function revokeTransferApprovalTask(input: {
	taskId: string;
	actorId: string;
	actorName: string;
}): Promise<void> {
	const [original] = await db
		.select()
		.from(approvalTask)
		.where(eq(approvalTask.id, input.taskId))
		.limit(1);
	if (!original) throw new RejectionError("审批任务不存在");
	if (original.assigneeId !== input.actorId) {
		throw new RejectionError("只能撤回自己发起的转交");
	}
	const instance = await getApprovalInstanceRow(original.instanceId);
	if (!instance) throw new RejectionError("审批单据不存在");
	if (instance.status !== "running") throw new RejectionError("该单据已结束");
	if (instance.round !== original.round) {
		throw new RejectionError("该任务属于已结束的轮次");
	}
	const [record] = await db
		.select()
		.from(approvalRecord)
		.where(
			and(
				eq(approvalRecord.taskId, original.id),
				eq(approvalRecord.action, "transfer"),
			),
		)
		.orderBy(desc(approvalRecord.createdAt))
		.limit(1);
	const transferTargetId = record?.targetUserId;
	if (!transferTargetId) throw new RejectionError("未找到对应的转交记录");

	const flow = parseFlowSnapshot(instance.flowSnapshot);
	const node = flowNodeById(flow, original.nodeId);
	if (node?.kind !== "approve")
		throw new RejectionError("节点不存在或不是审批节点");

	const outbox = await withTransaction(async (tx) => {
		const [locked] = await tx
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, instance.id))
			.for("update");
		if (locked?.status !== "running") throw new RejectionError("该单据已结束");
		const [target] = await tx
			.select()
			.from(approvalTask)
			.where(
				and(
					eq(approvalTask.instanceId, original.instanceId),
					eq(approvalTask.nodeId, original.nodeId),
					eq(approvalTask.round, original.round),
					eq(approvalTask.entrySeq, original.entrySeq),
					eq(approvalTask.assigneeId, transferTargetId),
					eq(approvalTask.status, "pending"),
				),
			)
			.limit(1);
		if (!target) throw new RejectionError("转交后的任务已处理，无法撤回");

		const now = new Date();
		await tx
			.update(approvalTask)
			.set({ status: "canceled", completedAt: now, updatedAt: now })
			.where(
				and(eq(approvalTask.id, target.id), eq(approvalTask.status, "pending")),
			);
		await dismissApprovalTodos([target.id], tx);

		await tx
			.update(approvalTask)
			.set({ status: "pending", completedAt: null, updatedAt: now })
			.where(eq(approvalTask.id, original.id));
		await createTodo(
			{
				source: "approval",
				assigneeId: input.actorId,
				approvalTaskId: original.id,
				link: approvalTaskLink(original.instanceId, original.id),
				title: `待审批：${locked.subjectTitle}`,
				dueAt: original.dueAt ?? undefined,
			},
			tx,
		);

		const session = buildEngineSession({
			tx,
			instance: locked,
			flow,
			actorKind: "client",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertRecord(session, {
			action: "revoke_transfer",
			nodeId: original.nodeId,
			entrySeq: original.entrySeq,
			taskId: original.id,
			targetUserId: transferTargetId,
		});
		await queueNotification(session, {
			kind: "cc",
			userIds: [transferTargetId],
			title: `转交已撤回：${locked.subjectTitle}`,
			link: approvalInstanceLink(locked.id),
		});
		return session.outbox;
	});

	await flushApprovalOutbox(outbox);
	logCrud(
		{ id: input.actorId, username: input.actorName },
		"approval",
		"revoke_transfer",
		{ id: instance.id, name: instance.subjectTitle },
		{ targetType: "approval_instance", operatorType: "client" },
	);
}

/** 加签：给节点追加审批人（任何模式都可加，追加后按节点模式参与结论计算） */
export async function addSignApprovalTask(input: {
	taskId: string;
	actorId: string;
	actorName: string;
	targetUserId: string;
	comment?: string;
}): Promise<void> {
	const [task] = await db
		.select()
		.from(approvalTask)
		.where(eq(approvalTask.id, input.taskId))
		.limit(1);
	if (!task) throw new RejectionError("审批任务不存在");
	if (task.assigneeId !== input.actorId)
		throw new RejectionError("只能为自己的任务加签");
	if (task.status !== "pending") throw new RejectionError("该任务已处理");

	const instance = await getApprovalInstanceRow(task.instanceId);
	if (instance?.status !== "running") {
		throw new RejectionError("该单据已结束");
	}
	const flow = parseFlowSnapshot(instance.flowSnapshot);
	const node = flowNodeById(flow, task.nodeId);
	if (node?.kind !== "approve") throw new RejectionError("节点不存在");

	const brief = await getClientUserBriefs([input.targetUserId], {
		revealContact: false,
	});
	const target = brief[input.targetUserId];
	if (!target || target.isDeleted || target.status !== "active") {
		throw new RejectionError("加签目标用户不存在或已停用");
	}

	const outbox = await withTransaction(async (tx) => {
		const [locked] = await tx
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, instance.id))
			.for("update");
		if (locked?.status !== "running") {
			throw new RejectionError("该单据已结束");
		}
		if (locked.round !== task.round) {
			throw new RejectionError("该任务属于已结束的轮次");
		}
		const session = buildEngineSession({
			tx,
			instance: locked,
			flow,
			actorKind: "client",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertTaskWithTodo(session, {
			nodeId: task.nodeId,
			entrySeq: task.entrySeq,
			assigneeId: input.targetUserId,
			dueAt: task.dueAt,
			autoDecide: task.autoDecide,
		});
		await insertRecord(session, {
			action: "add_sign",
			nodeId: task.nodeId,
			taskId: task.id,
			comment: input.comment,
			targetUserId: input.targetUserId,
		});
		return session.outbox;
	});

	await flushApprovalOutbox(outbox);
	logCrud(
		{ id: input.actorId, username: input.actorName },
		"approval",
		"add_sign",
		{ id: instance.id, name: instance.subjectTitle },
		{ targetType: "approval_instance", operatorType: "client" },
	);
}
