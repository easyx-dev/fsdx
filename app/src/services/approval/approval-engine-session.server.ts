/**
 * 审批推进会话：运行时上下文与所有「会话级」写入原语
 *
 * 会话是纯内存上下文（事务、实例、流程快照、outbox 与缓冲），这里集中承载实例收尾、
 * 节点运行态、任务取消、记录写入与通知入队；节点处理器在 approval-engine.server.ts。
 */

import {
	type ApprovalFlowConfig,
	type ApproveNode,
	type DelayNode,
	type FlowFieldChange,
	type FlowFieldDescriptor,
	type FlowNode,
	type FlowRuntimeContext,
	INSTANCE_RESULT_LABELS,
} from "@fsdx/approval/schema";
import type { JsonValue } from "@fsdx/form-engine/schema";
import {
	DEFAULT_FUNCTION_REGISTRY,
	evaluateExpression,
	toDayjs,
} from "@fsdx/lib/expression";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "#/db/index";
import {
	type ApprovalActorKind,
	type ApprovalInstanceResult,
	type ApprovalRecordAction,
	approvalInstance,
	approvalNodeRun,
	approvalRecord,
	approvalTask,
} from "#/db/schema";
import { writeInbox, writeInboxBatch } from "#/services/message/message.server";
import { createTodo, dismissApprovalTodos } from "#/services/todo/todo.server";
import { approvalInstanceLink, approvalTaskLink } from "./approval.constants";
import { resolveApprovers } from "./approval-approver.server";
import { resolveApprovalDueAt } from "./approval-calendar.server";
import { cancelWaitingTokens } from "./approval-token.server";

export interface EngineSession {
	tx: Tx;
	instance: typeof approvalInstance.$inferSelect;
	flow: ApprovalFlowConfig;
	subjectFields: FlowFieldDescriptor[];
	actorKind: ApprovalActorKind;
	actorId: string | null;
	actorName?: string;
	externalApprovers?: readonly string[];
	/** 事务提交后要发的通知 */
	outbox: EngineOutboxItem[];
	/** 同一进程内已用到的节点进入序号，避免每次进入都查库 */
	entrySeqCache: Map<string, number>;
	/** 求值异常（写入 condition_error 记录并告警） */
	conditionIssues: string[];
}

/**
 * 组装推进会话
 *
 * 会话是纯内存上下文：outbox、进入序号缓存与求值异常缓冲都在这里初始化，
 * 调用方不必各自拼一份字段。
 */
export function buildEngineSession(input: {
	tx: Tx;
	instance: EngineSession["instance"];
	flow: ApprovalFlowConfig;
	subjectFields?: FlowFieldDescriptor[];
	actorKind: ApprovalActorKind;
	actorId: string | null;
	actorName?: string;
	externalApprovers?: readonly string[];
}): EngineSession {
	return {
		tx: input.tx,
		instance: input.instance,
		flow: input.flow,
		subjectFields: input.subjectFields ?? [],
		actorKind: input.actorKind,
		actorId: input.actorId,
		actorName: input.actorName,
		externalApprovers: input.externalApprovers,
		outbox: [],
		entrySeqCache: new Map<string, number>(),
		conditionIssues: [],
	};
}

/** 待发通知 */
export type EngineOutboxItem =
	| {
			kind: "task";
			taskId: string;
			assigneeId: string;
			title: string;
			link: string;
	  }
	| { kind: "cc"; userIds: string[]; title: string; link: string }
	| {
			kind: "result";
			userIds: string[];
			title: string;
			link: string;
			result: ApprovalInstanceResult;
	  }
	| {
			kind: "externalTask";
			instanceId: string;
			taskId: string;
			nodeId: string;
			externalId: string;
			title: string;
	  };

/**
 * 记一条通知：站内信在事务内落库（崩溃也不会丢），渠道外发交给提交后的 flush
 *
 * 这是「状态正确 + 站内信必达」的实现点：外发失败只影响邮件，列表与红点已经可见。
 */
export async function queueNotification(
	session: EngineSession,
	item: EngineOutboxItem,
): Promise<void> {
	if (item.kind === "task") {
		await writeInbox(
			{
				user: { id: item.assigneeId, type: "client" },
				title: `待审批：${item.title}`,
				link: item.link,
			},
			session.tx,
		);
	} else if (item.kind === "cc") {
		await writeInboxBatch(
			item.userIds.map((id) => ({
				user: { id, type: "client" as const },
				title: item.title,
				link: item.link,
			})),
			session.tx,
		);
	} else if (item.kind === "result") {
		await writeInboxBatch(
			item.userIds.map((id) => ({
				user: { id, type: "client" as const },
				title: `${item.title}：${INSTANCE_RESULT_LABELS[item.result]}`,
				link: item.link,
			})),
			session.tx,
		);
	}
	session.outbox.push(item);
}

/** 节点名称（缺省回退 id） */
export function nodeName(node: FlowNode): string {
	return node.name ?? node.id;
}

/** 任务标题 */
export function taskTitle(session: EngineSession, node: FlowNode): string {
	return `${session.instance.subjectTitle} · ${nodeName(node)}`;
}

/** 条件求值上下文：求值异常收集到会话，收尾时统一落库与告警 */
export function runtimeContext(session: EngineSession): FlowRuntimeContext {
	return {
		values: session.instance.currentSnapshot,
		onIssue: (code, message) => {
			session.conditionIssues.push(`${code}: ${message}`);
		},
	};
}

/** 写一条审批记录 */
export async function insertRecord(
	session: EngineSession,
	input: {
		action: ApprovalRecordAction;
		nodeId?: string | null;
		taskId?: string | null;
		entrySeq?: number;
		comment?: string | null;
		attachmentIds?: string[] | null;
		targetUserId?: string | null;
		targetNodeId?: string | null;
		actorKind?: ApprovalActorKind;
		actorId?: string | null;
		actorName?: string | null;
		changes?: FlowFieldChange[] | null;
		snapshotAfter?: Record<string, JsonValue> | null;
	},
): Promise<void> {
	await session.tx.insert(approvalRecord).values({
		instanceId: session.instance.id,
		taskId: input.taskId ?? null,
		nodeId: input.nodeId ?? null,
		round: session.instance.round,
		entrySeq: input.entrySeq ?? 1,
		action: input.action,
		actorId: input.actorId ?? session.actorId,
		actorKind: input.actorKind ?? session.actorKind,
		actorName: input.actorName ?? session.actorName ?? null,
		targetUserId: input.targetUserId ?? null,
		targetNodeId: input.targetNodeId ?? null,
		comment: input.comment ?? null,
		attachmentIds: input.attachmentIds ?? null,
		changes: input.changes ?? null,
		snapshotAfter: input.snapshotAfter ?? null,
	});
}

/** 取消节点的未处理任务，并关闭对应待办 */
export async function cancelTasks(
	session: EngineSession,
	taskIds: string[],
): Promise<void> {
	if (taskIds.length === 0) return;
	await session.tx
		.update(approvalTask)
		.set({ status: "canceled", completedAt: new Date(), updatedAt: new Date() })
		.where(
			and(
				inArray(approvalTask.id, taskIds),
				eq(approvalTask.status, "pending"),
			),
		);
	await dismissApprovalTodos(taskIds, session.tx);
}

/** 取消实例内全部未处理任务 */
export async function cancelAllPendingTasks(
	session: EngineSession,
): Promise<void> {
	const rows = await session.tx
		.select({ id: approvalTask.id })
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.instanceId, session.instance.id),
				eq(approvalTask.status, "pending"),
			),
		);
	await cancelTasks(
		session,
		rows.map((row) => row.id),
	);
}

/**
 * 实例收尾：置终态、取消未处理任务与等待中的令牌、通知发起人
 *
 * 只有终态才取消全部令牌：正常走到结束节点时令牌已经逐个消费完毕。
 */
export async function finishInstance(
	session: EngineSession,
	result: ApprovalInstanceResult,
): Promise<void> {
	if (session.instance.status === "finished") return;
	const now = new Date();
	session.instance = {
		...session.instance,
		status: "finished",
		result,
		completedAt: now,
	};
	await session.tx
		.update(approvalInstance)
		.set({
			status: "finished",
			result,
			completedAt: now,
			updatedAt: now,
		})
		.where(eq(approvalInstance.id, session.instance.id));
	await cancelAllPendingTasks(session);
	await cancelWaitingTokens(session.tx, {
		instanceId: session.instance.id,
		round: session.instance.round,
	});

	if (session.instance.submitterId) {
		await queueNotification(session, {
			kind: "result",
			userIds: [session.instance.submitterId],
			title: `${session.instance.subjectTitle}审批结束`,
			link: approvalInstanceLink(session.instance.id),
			result,
		});
	}
}

/** 节点运行态：同轮同节点同进入序号的运行态唯一，重复进入即更新 */
export async function setNodeRun(
	session: EngineSession,
	nodeId: string,
	entrySeq: number,
	status: "pending" | "done" | "skipped",
	skipReason?: string,
): Promise<void> {
	const finishedAt = status === "pending" ? null : new Date();
	const values = {
		instanceId: session.instance.id,
		nodeId,
		round: session.instance.round,
		entrySeq,
		status,
		finishedAt,
		skipReason: skipReason ?? null,
	};
	await session.tx
		.insert(approvalNodeRun)
		.values(values)
		.onConflictDoUpdate({
			target: [
				approvalNodeRun.instanceId,
				approvalNodeRun.nodeId,
				approvalNodeRun.round,
				approvalNodeRun.entrySeq,
			],
			set: { status, finishedAt, skipReason: skipReason ?? null },
		});
}

/** 节点跳过：写记录与运行态 */
export async function skipNode(
	session: EngineSession,
	node: FlowNode,
	entrySeq: number,
	reason: string,
): Promise<void> {
	await setNodeRun(session, node.id, entrySeq, "skipped", reason);
	await insertRecord(session, {
		action: "skip",
		nodeId: node.id,
		entrySeq,
		comment: reason,
	});
}

/** 延时节点的截止时刻：固定时长或按表达式求值 */
export async function resolveDelayDueAt(
	node: DelayNode,
	session: EngineSession,
): Promise<Date> {
	if (node.hours) return resolveApprovalDueAt(node.hours, node.calendar);
	const text = node.until ?? "";
	const result = evaluateExpression(text, {
		values: session.instance.currentSnapshot,
		functions: DEFAULT_FUNCTION_REGISTRY,
	});
	if (!result.ok) {
		throw new Error(
			`延时节点「${nodeName(node)}」的截止表达式求值失败：${result.error}`,
		);
	}
	try {
		return toDayjs(result.value, `延时节点「${nodeName(node)}」`).toDate();
	} catch {
		throw new Error(`延时节点「${nodeName(node)}」的截止表达式不是有效时间`);
	}
}

/** 进入抄送节点：生成已完成的 cc 任务 + 通知 */
export async function enterCcNode(
	session: EngineSession,
	node: Extract<FlowNode, { kind: "cc" }>,
	entrySeq: number,
): Promise<void> {
	const resolved = await resolveApprovers(node.recipients, {
		subjectType: session.instance.subjectType,
		subjectId: session.instance.subjectId,
		submitterId: session.instance.submitterId,
		submitterKind: session.instance.submitterKind,
		values: session.instance.currentSnapshot,
		externalApprovers: session.externalApprovers,
	});
	const now = new Date();
	for (const assigneeId of resolved.userIds) {
		await session.tx
			.insert(approvalTask)
			.values({
				instanceId: session.instance.id,
				nodeId: node.id,
				round: session.instance.round,
				entrySeq,
				assigneeId,
				kind: "cc",
				status: "done",
				completedAt: now,
			})
			.onConflictDoNothing();
	}
	for (const externalId of resolved.externalIds) {
		await session.tx
			.insert(approvalTask)
			.values({
				instanceId: session.instance.id,
				nodeId: node.id,
				round: session.instance.round,
				entrySeq,
				assigneeExternal: { externalId },
				kind: "cc",
				status: "done",
				completedAt: now,
			})
			.onConflictDoNothing();
	}
	await setNodeRun(session, node.id, entrySeq, "done");
	await insertRecord(session, { action: "cc", nodeId: node.id, entrySeq });
	if (resolved.userIds.length > 0) {
		await queueNotification(session, {
			kind: "cc",
			userIds: resolved.userIds,
			title: `抄送：${session.instance.subjectTitle}`,
			link: approvalInstanceLink(session.instance.id),
		});
	}
}

/**
 * 生成审批任务与待办
 *
 * 返回真正创建的任务数：唯一键冲突（同一激活上该人已有任务）时静默跳过不报错，
 * 调用方据此判断「转交是否成立」——转交前必须确认新任务已生成。
 */
export async function createApproveTasks(
	session: EngineSession,
	node: ApproveNode,
	entrySeq: number,
	userIds: string[],
	externalIds: string[],
): Promise<number> {
	const dueAt = node.dueHours
		? await resolveApprovalDueAt(node.dueHours, node.calendar)
		: null;
	// 配了升级链就交给升级任务逐级处理，避免两套超时机制同时改任务
	const hasEscalation = (node.escalation?.length ?? 0) > 0;
	const autoDecide = hasEscalation
		? "none"
		: node.timeoutAction === "approve"
			? "approve"
			: node.timeoutAction === "reject"
				? "reject"
				: "none";

	let created = 0;
	for (const assigneeId of userIds) {
		const [task] = await session.tx
			.insert(approvalTask)
			.values({
				instanceId: session.instance.id,
				nodeId: node.id,
				round: session.instance.round,
				entrySeq,
				assigneeId,
				kind: "approve",
				dueAt,
				autoDecide,
			})
			.onConflictDoNothing()
			.returning();
		if (!task) continue;
		await createTodo(
			{
				source: "approval",
				assigneeId,
				approvalTaskId: task.id,
				link: approvalTaskLink(session.instance.id, task.id),
				title: `待审批：${taskTitle(session, node)}`,
				dueAt: dueAt ?? undefined,
			},
			session.tx,
		);
		await queueNotification(session, {
			kind: "task",
			taskId: task.id,
			assigneeId,
			title: taskTitle(session, node),
			link: approvalTaskLink(session.instance.id, task.id),
		});
		created += 1;
	}

	for (const externalId of externalIds) {
		const [task] = await session.tx
			.insert(approvalTask)
			.values({
				instanceId: session.instance.id,
				nodeId: node.id,
				round: session.instance.round,
				entrySeq,
				assigneeExternal: { externalId },
				kind: "approve",
				dueAt,
				autoDecide,
			})
			.onConflictDoNothing()
			.returning();
		if (!task) continue;
		await queueNotification(session, {
			kind: "externalTask",
			instanceId: session.instance.id,
			taskId: task.id,
			nodeId: node.id,
			externalId,
			title: taskTitle(session, node),
		});
		created += 1;
	}
	return created;
}
