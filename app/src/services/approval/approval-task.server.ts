/**
 * 审批任务：单条决策状态机与任务台账
 *
 * 一次决策 = 校验归属与可写字段 → 落记录与字段变更 → 推进节点。
 * 批量、转交、加签等动作在 approval-task-actions.server.ts，查询在 approval-task-query.server.ts。
 */

import {
	diffFlowValues,
	type FlowFieldChange,
	type FlowFieldDescriptor,
	flowNodeById,
} from "@fsdx/approval/schema";
import type { JsonValue } from "@fsdx/form-engine/schema";
import { and, eq } from "drizzle-orm";
import { db, withTransaction } from "#/db/index";
import { approvalInstance, approvalTask } from "#/db/schema";
import { completeApprovalTodos, createTodo } from "#/services/todo/todo.server";
import { logger } from "#/shared-services/logger";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { RejectionError } from "#/utils/error-utils";
import { approvalTaskLink } from "./approval.constants";
import {
	buildEngineSession,
	cancelAllPendingTasks,
	type EngineSession,
	finalizeNode,
	finishInstance,
	insertRecord,
	runEngine,
} from "./approval-engine.server";
import {
	getApprovalInstanceRow,
	parseFlowSnapshot,
	syncApprovalOutcomeForInstance,
} from "./approval-instance.server";
import { flushApprovalOutbox } from "./approval-notify.server";
import {
	ensureApprovalSubjectAdapters,
	getApprovalSubjectAdapter,
} from "./approval-subject.server";
import { cancelWaitingTokens } from "./approval-token.server";

/** 处理动作 */
export type TaskDecisionAction = "approve" | "reject" | "return";

/** 处理入参 */
export interface DecideTaskInput {
	taskId: string;
	action: TaskDecisionAction;
	/** 内部处理人（外部系统调用时为空，用 externalId 校验） */
	actorId?: string | null;
	actorName?: string | null;
	/** 外部审批人标识 */
	externalId?: string;
	/** 外部接入凭证 id：限制只能处理该凭证创建的单据 */
	clientId?: string;
	comment?: string;
	attachmentIds?: string[];
	/** 节点可写字段的修改 */
	fields?: Record<string, JsonValue>;
	/** 回退到该节点（仅 action=return 且有值时生效），否则退回发起人 */
	targetNodeId?: string;
}

/** 内部处理人身份校验；外部处理人按 externalId 匹配 */
function assertTaskOwnership(
	task: typeof approvalTask.$inferSelect,
	input: DecideTaskInput,
): void {
	if (task.assigneeId) {
		if (!input.actorId || task.assigneeId !== input.actorId) {
			throw new RejectionError("该任务不属于你");
		}
		return;
	}
	const externalId = task.assigneeExternal?.externalId;
	if (!externalId || input.externalId !== externalId) {
		throw new RejectionError("该任务不属于当前调用方");
	}
}

/** 只允许写节点声明的字段 */
function assertWritableFields(
	patch: Record<string, JsonValue> | undefined,
	writable: readonly string[],
): void {
	if (!patch) return;
	const invalid = Object.keys(patch).filter((key) => !writable.includes(key));
	if (invalid.length > 0) {
		throw new RejectionError(`字段不可在此节点修改：${invalid.join("、")}`);
	}
}

/**
 * 取主体字段描述（变更对比用）
 *
 * 外部主体没有可描述的业务表（快照由调用方自述），此时返回空数组，
 * 由调用方退化为「按被改字段名生成描述」，保证变更记录不缺项。
 * describe 抛错多为适配器/库故障而非「不支持」，故降级时记 warn 而不是静默吞掉。
 */
async function loadSubjectFields(
	subjectType: string,
	subjectId: string,
): Promise<FlowFieldDescriptor[]> {
	await ensureApprovalSubjectAdapters();
	const adapter = getApprovalSubjectAdapter(subjectType);
	if (!adapter) return [];
	try {
		return (await adapter.describe(subjectId)).fields;
	} catch (error) {
		logger.warn(
			{ err: error, subjectType, subjectId },
			"审批主体字段描述失败，本次按字段名生成变更描述",
		);
		return [];
	}
}

/** 生成一条审批任务并落待办（转交 / 加签也用它，保持待办与通知口径一致） */
export async function insertTaskWithTodo(
	session: EngineSession,
	input: {
		nodeId: string;
		/** 与来源任务一致的进入序号：回退后的节点转交/加签不能落到旧激活上 */
		entrySeq: number;
		assigneeId: string;
		dueAt: Date | null;
		autoDecide: "none" | "approve" | "reject";
	},
): Promise<string> {
	const [task] = await session.tx
		.insert(approvalTask)
		.values({
			instanceId: session.instance.id,
			nodeId: input.nodeId,
			round: session.instance.round,
			entrySeq: input.entrySeq,
			assigneeId: input.assigneeId,
			kind: "approve",
			dueAt: input.dueAt,
			autoDecide: input.autoDecide,
		})
		.onConflictDoNothing()
		.returning();
	if (!task) throw new RejectionError("该审批人已在此节点有任务");
	await createTodo(
		{
			source: "approval",
			assigneeId: input.assigneeId,
			approvalTaskId: task.id,
			link: approvalTaskLink(session.instance.id, task.id),
			title: `待审批：${session.instance.subjectTitle}`,
			dueAt: input.dueAt ?? undefined,
		},
		session.tx,
	);
	// 通知在事务提交后统一发送，避免回滚后留下指向不存在任务的通知
	session.outbox.push({
		kind: "task",
		taskId: task.id,
		assigneeId: input.assigneeId,
		title: session.instance.subjectTitle,
		link: approvalTaskLink(session.instance.id, task.id),
	});
	return task.id;
}

/**
 * 处理任务
 *
 * 事务顺序：抢占任务 → 写回可见字段（同一事务执行器）→ 记录变更 → 判定节点结论。
 * 抢占失败直接拒绝，不会留下「数据已改但任务未完成」的半成品。
 */
export async function decideApprovalTask(input: DecideTaskInput): Promise<{
	result: "pending" | "approve" | "reject" | "returned" | "returned_to";
}> {
	const [rawTask] = await db
		.select()
		.from(approvalTask)
		.where(eq(approvalTask.id, input.taskId))
		.limit(1);
	if (!rawTask) throw new RejectionError("审批任务不存在");
	assertTaskOwnership(rawTask, input);
	if (rawTask.status !== "pending") throw new RejectionError("该任务已处理");

	if (input.action === "reject" && !input.comment?.trim()) {
		throw new Error("驳回必须填写意见");
	}
	if (input.action === "return" && !input.comment?.trim()) {
		throw new Error("退回必须填写原因");
	}

	const instance = await getApprovalInstanceRow(rawTask.instanceId);
	if (!instance) throw new RejectionError("审批单据不存在");
	if (input.clientId && instance.callbackClientId !== input.clientId) {
		throw new RejectionError("无权处理该审批单据");
	}
	if (instance.status === "suspended") {
		throw new RejectionError("该单据已挂起，恢复后才能处理");
	}
	if (instance.status !== "running") throw new RejectionError("该单据已结束");

	const flow = parseFlowSnapshot(instance.flowSnapshot);
	const node = flowNodeById(flow, rawTask.nodeId);
	if (node?.kind !== "approve") {
		throw new Error(`节点不存在或不是审批节点：${rawTask.nodeId}`);
	}
	assertWritableFields(input.fields, node.writableFields ?? []);
	// 只有修改字段时才需要主体字段描述；外部主体无 describe，避免无字段同意被误拦
	const subjectFields =
		input.fields && Object.keys(input.fields).length > 0
			? await loadSubjectFields(instance.subjectType, instance.subjectId)
			: [];

	if (
		input.action === "approve" &&
		node.commentRequired &&
		!input.comment?.trim()
	) {
		throw new Error("该节点同意时必须填写意见");
	}

	const outcome = await withTransaction(async (tx) => {
		// 实例级行锁：同一单据的并发处理串行化，避免会签卡死 / 或签重复推进
		const [locked] = await tx
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, instance.id))
			.for("update");
		if (locked?.status === "suspended") {
			throw new RejectionError("该单据已挂起，恢复后才能处理");
		}
		if (locked?.status !== "running") {
			throw new RejectionError("该单据已结束");
		}
		if (locked.round !== rawTask.round) {
			throw new RejectionError("该任务属于已结束的轮次");
		}
		const [claimed] = await tx
			.update(approvalTask)
			.set({
				status: "done",
				decision:
					input.action === "approve"
						? "approve"
						: input.action === "reject"
							? "reject"
							: null,
				completedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(approvalTask.id, input.taskId),
					eq(approvalTask.status, "pending"),
				),
			)
			.returning();
		if (!claimed) throw new RejectionError("该任务已处理");
		// 任务处理后待办同步完成，避免待办中心残留
		await completeApprovalTodos([claimed.id], tx);

		const before = locked.currentSnapshot;
		const after = input.fields ? { ...before, ...input.fields } : before;
		// 主体无法描述字段时（外部主体）按被改字段名生成描述，变更记录仍然完整
		const diffFields =
			subjectFields.length > 0
				? subjectFields
				: Object.keys(input.fields ?? {}).map((key) => ({
						key,
						label: key,
					}));
		const changes: FlowFieldChange[] = input.fields
			? diffFlowValues(diffFields, before, after)
			: [];

		if (input.fields && Object.keys(input.fields).length > 0) {
			await ensureApprovalSubjectAdapters();
			const adapter = getApprovalSubjectAdapter(instance.subjectType);
			// 没有写回能力的主体（外部单据）只更新审批侧快照，最新值随终态 webhook 带给调用方
			if (adapter?.applyPatch) {
				await adapter.applyPatch(instance.subjectId, input.fields, {
					actorId: input.actorId ?? null,
					actorKind: input.actorId ? "client" : "external",
					allowedFields: node.writableFields ?? [],
					round: locked.round,
					executor: tx,
				});
			}
			await tx
				.update(approvalInstance)
				.set({ currentSnapshot: after, updatedAt: new Date() })
				.where(eq(approvalInstance.id, locked.id));
		}

		const session = buildEngineSession({
			tx,
			instance: { ...locked, currentSnapshot: after },
			flow,
			subjectFields,
			actorKind: input.actorId ? "client" : "external",
			actorId: input.actorId ?? null,
			actorName: input.actorName ?? input.externalId,
		});

		// 回退到指定节点：同轮内重入（entrySeq 递增），实例继续运行
		if (input.action === "return" && input.targetNodeId) {
			const target = flowNodeById(flow, input.targetNodeId);
			if (!target) throw new RejectionError("回退目标节点不存在");
			// 回退到网关/延时/抄送节点没有「重新处理」的语义，且汇合网关还会让重入令牌缺分支组
			if (target.kind !== "approve") {
				throw new RejectionError("只能回退到审批节点");
			}
			if (!(node.returnTargets ?? []).includes(input.targetNodeId)) {
				throw new RejectionError("该节点不允许回退到目标节点");
			}
			await insertRecord(session, {
				action: "return_to",
				nodeId: rawTask.nodeId,
				entrySeq: rawTask.entrySeq,
				taskId: rawTask.id,
				comment: input.comment,
				attachmentIds: input.attachmentIds,
				targetNodeId: input.targetNodeId,
				changes,
				snapshotAfter: changes.length > 0 ? after : null,
			});
			// 回退是「重走」语义：其他分支的待处理任务与令牌一并作废，避免残留在途
			await cancelAllPendingTasks(session);
			await cancelWaitingTokens(tx, {
				instanceId: locked.id,
				round: locked.round,
			});
			await runEngine(session, [{ nodeId: input.targetNodeId }]);
			return { result: "returned_to" as const, outbox: session.outbox };
		}

		await insertRecord(session, {
			action: input.action,
			nodeId: rawTask.nodeId,
			entrySeq: rawTask.entrySeq,
			taskId: rawTask.id,
			comment: input.comment,
			attachmentIds: input.attachmentIds,
			changes,
			snapshotAfter: changes.length > 0 ? after : null,
		});

		if (input.action === "return") {
			await finishInstance(session, "returned");
			return { result: "returned" as const, outbox: session.outbox };
		}

		const decision = await finalizeNode(session, node, rawTask.entrySeq);
		return { result: decision, outbox: session.outbox };
	});

	await flushApprovalOutbox(outcome.outbox);
	await syncApprovalOutcomeForInstance(instance.id);

	logCrud(
		{
			id: input.actorId ?? null,
			username: input.actorName ?? input.externalId ?? "",
		},
		"approval",
		input.action,
		{ id: instance.id, name: instance.subjectTitle },
		{
			targetType: "approval_instance",
			operatorType: input.actorId ? "client" : "system",
		},
	);
	return { result: outcome.result };
}

export * from "./approval-task-actions.server";
export * from "./approval-task-query.server";
