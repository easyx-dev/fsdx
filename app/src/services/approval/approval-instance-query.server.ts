/**
 * 审批实例的列表查询：我的审批、管理端全量、主体摘要与企业视图
 *
 * 查询只做投影与数据范围过滤，不做状态流转；权限判定仍由调用方的中间件与守卫负责。
 */

import {
	type ApprovalFlowConfig,
	type ApprovalInstanceResult,
	type FlowProgress,
	flowNodeById,
} from "@fsdx/approval/schema";
import { and, asc, desc, eq, ilike, inArray, or } from "drizzle-orm";
import { db } from "#/db/index";
import {
	type ApprovalInstanceStatus,
	approvalFlow,
	approvalInstance,
	approvalNodeRun,
	approvalRecord,
	approvalTask,
	approvalToken,
} from "#/db/schema";
import { getClientUserBriefs } from "#/services/client-user/client-user.server";
import { paginationOffset } from "#/shared-services/query/query-utils.server";
import { approvalTaskLink } from "./approval.constants";
import {
	type ApprovalInstanceRow,
	getApprovalInstanceRow,
	parseFlowSnapshot,
} from "./approval-instance-core.server";
import {
	assertCanViewApproval,
	buildProgress,
	listActiveNodeIds,
} from "./approval-instance-progress.server";

/** 审批中心列表行：实例字段 + 当前待办任务 / 节点名 */
export interface MyApprovalRow extends ApprovalInstanceRow {
	/** 当前用户名下该实例待处理的审批任务（待我审批 tab 用） */
	pendingTaskId?: string;
	/** 当前节点名称（待我审批 tab 用） */
	currentNodeName?: string | null;
}

/** 主体详情页展示的审批摘要（无权限返回 null，不阻断业务详情） */
export interface ApprovalSubjectSummary {
	instanceId: string;
	status: ApprovalInstanceStatus;
	result: ApprovalInstanceResult | null;
	currentNodeId: string | null;
	currentNodeName: string | null;
	/** 并行分支下同时活跃的节点 */
	activeNodeIds: readonly string[];
	round: number;
	createdAt: Date;
	/** 当前轮次的节点进度（记录详情侧栏时间线用） */
	flow: ApprovalFlowConfig;
	progress: FlowProgress;
	/** 各节点实际审批 / 抄送人姓名（按任务归属聚合） */
	nodeAssignees: Record<string, string[]>;
	/** 当前用户名下可处理的待办任务 */
	myTaskIds: string[];
}

/**
 * 主体的全部审批摘要（同一主体并发多条流程时逐条返回，按提交时间正序）
 *
 * 门户「我的数据」详情据此并列展示多条审批进度，避免只看到最新一条而漏掉在途流程。
 */
export async function getApprovalSummariesForSubject(input: {
	subjectType: string;
	subjectId: string;
	userId: string;
}): Promise<ApprovalSubjectSummary[]> {
	const rows = await db
		.select()
		.from(approvalInstance)
		.where(
			and(
				eq(approvalInstance.subjectType, input.subjectType),
				eq(approvalInstance.subjectId, input.subjectId),
			),
		)
		.orderBy(asc(approvalInstance.createdAt));
	const summaries: ApprovalSubjectSummary[] = [];
	for (const row of rows) {
		const summary = await buildSubjectSummary(row, input.userId);
		if (summary) summaries.push(summary);
	}
	return summaries;
}

/** 单条实例的摘要投影：无查看权限返回 null（不阻断业务详情） */
async function buildSubjectSummary(
	instance: ApprovalInstanceRow,
	userId: string,
): Promise<ApprovalSubjectSummary | null> {
	try {
		await assertCanViewApproval({
			instanceId: instance.id,
			userId,
		});
	} catch {
		return null;
	}
	const flow = parseFlowSnapshot(instance.flowSnapshot);
	const tasks = await db
		.select({
			id: approvalTask.id,
			nodeId: approvalTask.nodeId,
			assigneeId: approvalTask.assigneeId,
			kind: approvalTask.kind,
			status: approvalTask.status,
		})
		.from(approvalTask)
		.where(eq(approvalTask.instanceId, instance.id));
	const assigneeIds = [
		...new Set(
			tasks
				.map((task) => task.assigneeId)
				.filter((id): id is string => Boolean(id)),
		),
	];
	const briefs =
		assigneeIds.length > 0
			? await getClientUserBriefs(assigneeIds, { revealContact: false })
			: {};
	const nodeAssignees: Record<string, string[]> = {};
	for (const task of tasks) {
		const name = task.assigneeId ? briefs[task.assigneeId]?.username : null;
		if (!name) continue;
		const list = nodeAssignees[task.nodeId] ?? [];
		nodeAssignees[task.nodeId] = list;
		if (!list.includes(name)) list.push(name);
	}
	const [runs, records, tokens] = await Promise.all([
		db
			.select({
				nodeId: approvalNodeRun.nodeId,
				round: approvalNodeRun.round,
				entrySeq: approvalNodeRun.entrySeq,
				status: approvalNodeRun.status,
			})
			.from(approvalNodeRun)
			.where(eq(approvalNodeRun.instanceId, instance.id))
			.orderBy(approvalNodeRun.round, approvalNodeRun.startedAt),
		db
			.select({
				nodeId: approvalRecord.nodeId,
				round: approvalRecord.round,
				entrySeq: approvalRecord.entrySeq,
				action: approvalRecord.action,
			})
			.from(approvalRecord)
			.where(eq(approvalRecord.instanceId, instance.id)),
		db
			.select({
				nodeId: approvalToken.nodeId,
				round: approvalToken.round,
				entrySeq: approvalToken.entrySeq,
				state: approvalToken.state,
			})
			.from(approvalToken)
			.where(eq(approvalToken.instanceId, instance.id))
			.orderBy(approvalToken.createdAt),
	]);
	const progress = buildProgress(instance, flow, runs, records, tokens);
	const currentNodeId = progress.currentNodeId ?? null;
	const node = currentNodeId ? flowNodeById(flow, currentNodeId) : undefined;
	return {
		instanceId: instance.id,
		status: instance.status,
		result: instance.result,
		currentNodeId,
		currentNodeName: node?.name ?? null,
		activeNodeIds: progress.activeNodeIds ?? [],
		round: instance.round,
		createdAt: instance.createdAt,
		flow,
		progress,
		nodeAssignees,
		myTaskIds: tasks
			.filter(
				(task) =>
					task.assigneeId === userId &&
					task.kind === "approve" &&
					task.status === "pending",
			)
			.map((task) => task.id),
	};
}

/** 我参与的审批：待我审批 / 我发起的 / 抄送我的 / 我已办 */
export async function listMyApprovalInstances(input: {
	userId: string;
	tab: "pending" | "created" | "cc" | "done";
}): Promise<MyApprovalRow[]> {
	if (input.tab === "pending") {
		const pending = await db
			.select({
				instanceId: approvalTask.instanceId,
				taskId: approvalTask.id,
				nodeId: approvalTask.nodeId,
			})
			.from(approvalTask)
			.where(
				and(
					eq(approvalTask.assigneeId, input.userId),
					eq(approvalTask.kind, "approve"),
					eq(approvalTask.status, "pending"),
				),
			)
			.orderBy(desc(approvalTask.createdAt));
		const taskByInstance = new Map<
			string,
			{ taskId: string; nodeId: string }
		>();
		for (const task of pending) {
			if (!taskByInstance.has(task.instanceId)) {
				taskByInstance.set(task.instanceId, {
					taskId: task.taskId,
					nodeId: task.nodeId,
				});
			}
		}
		const ids = [...taskByInstance.keys()];
		if (ids.length === 0) return [];
		const rows = await db
			.select()
			.from(approvalInstance)
			.where(inArray(approvalInstance.id, ids));
		// 保留任务创建顺序，并补节点名，供列表直接展示「在哪个节点等我」
		return ids
			.map((id) => rows.find((row) => row.id === id))
			.filter((row): row is ApprovalInstanceRow => Boolean(row))
			.map((row) => {
				// 「在哪个节点等我」以待办任务的节点为准，并行分支下比实例级节点更准确
				const waiting = taskByInstance.get(row.id);
				const flow = parseFlowSnapshot(row.flowSnapshot);
				const node = waiting ? flowNodeById(flow, waiting.nodeId) : undefined;
				return {
					...row,
					pendingTaskId: waiting?.taskId,
					currentNodeName: node?.name ?? null,
				};
			});
	}
	if (input.tab === "created") {
		return db
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.submitterId, input.userId))
			.orderBy(desc(approvalInstance.createdAt))
			.limit(100);
	}
	const tasks = await db
		.select({ instanceId: approvalTask.instanceId })
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.assigneeId, input.userId),
				// 抄送任务创建即完成；已办只看真正处理过的审批任务
				input.tab === "cc"
					? eq(approvalTask.kind, "cc")
					: and(
							eq(approvalTask.kind, "approve"),
							eq(approvalTask.status, "done"),
						),
			),
		);
	const ids = [...new Set(tasks.map((task) => task.instanceId))];
	if (ids.length === 0) return [];
	return db
		.select()
		.from(approvalInstance)
		.where(inArray(approvalInstance.id, ids))
		.orderBy(desc(approvalInstance.updatedAt))
		.limit(100);
}

/** 管理端实例列表 */
export async function listApprovalInstancesForAdmin(params: {
	flowId?: string;
	subjectType?: string;
	subjectId?: string;
	submitterId?: string;
	status?: ApprovalInstanceStatus;
	result?: ApprovalInstanceResult;
	keyword?: string;
	page?: number;
	pageSize?: number;
}) {
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const conditions = [
		params.flowId ? eq(approvalInstance.flowId, params.flowId) : undefined,
		params.subjectType
			? eq(approvalInstance.subjectType, params.subjectType)
			: undefined,
		params.subjectId
			? eq(approvalInstance.subjectId, params.subjectId)
			: undefined,
		params.submitterId
			? eq(approvalInstance.submitterId, params.submitterId)
			: undefined,
		params.status ? eq(approvalInstance.status, params.status) : undefined,
		params.result ? eq(approvalInstance.result, params.result) : undefined,
		params.keyword?.trim()
			? or(
					ilike(approvalInstance.subjectTitle, `%${params.keyword.trim()}%`),
					ilike(approvalInstance.subjectId, `%${params.keyword.trim()}%`),
				)
			: undefined,
	].filter((condition): condition is NonNullable<typeof condition> =>
		Boolean(condition),
	);
	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const rows = await db
		.select({
			instance: approvalInstance,
			flowName: approvalFlow.name,
		})
		.from(approvalInstance)
		.innerJoin(approvalFlow, eq(approvalFlow.id, approvalInstance.flowId))
		.where(where)
		.orderBy(desc(approvalInstance.createdAt))
		.limit(pageSize)
		.offset(paginationOffset(page, pageSize));

	const total = await db.$count(
		db.select({ id: approvalInstance.id }).from(approvalInstance).where(where),
	);
	return { records: rows, total, page, pageSize };
}

/**
 * 应用令牌的实例详情：管理视图，不限归属
 *
 * 与站内详情不同：不按查看者角色裁剪字段（应用令牌等价管理员），
 * 只返回审批单据、任务与处理记录，不透出主体内容的逐字段快照。
 */
export async function getApprovalInstanceForEnterprise(instanceId: string) {
	const instance = await getApprovalInstanceRow(instanceId);
	if (!instance) throw new Error("审批单据不存在");
	const activeNodeIds = await listActiveNodeIds(instance.id, instance.round);
	const [tasks, records] = await Promise.all([
		db
			.select({
				id: approvalTask.id,
				nodeId: approvalTask.nodeId,
				kind: approvalTask.kind,
				status: approvalTask.status,
				decision: approvalTask.decision,
				assigneeId: approvalTask.assigneeId,
				assigneeExternal: approvalTask.assigneeExternal,
				dueAt: approvalTask.dueAt,
				completedAt: approvalTask.completedAt,
			})
			.from(approvalTask)
			.where(eq(approvalTask.instanceId, instance.id))
			.orderBy(approvalTask.createdAt),
		db
			.select({
				id: approvalRecord.id,
				nodeId: approvalRecord.nodeId,
				round: approvalRecord.round,
				action: approvalRecord.action,
				actorId: approvalRecord.actorId,
				actorKind: approvalRecord.actorKind,
				actorName: approvalRecord.actorName,
				comment: approvalRecord.comment,
				createdAt: approvalRecord.createdAt,
			})
			.from(approvalRecord)
			.where(eq(approvalRecord.instanceId, instance.id))
			.orderBy(approvalRecord.createdAt),
	]);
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
		submitterId: instance.submitterId,
		submitterKind: instance.submitterKind,
		submitterExternal: instance.submitterExternal,
		callbackUrl: instance.callbackUrl,
		submittedAt: instance.submittedAt,
		completedAt: instance.completedAt,
		tasks: tasks.map((task) => ({
			...task,
			dueAt: task.dueAt ? task.dueAt.toISOString() : null,
			completedAt: task.completedAt ? task.completedAt.toISOString() : null,
			link: approvalTaskLink(instance.id, task.id),
		})),
		records,
	};
}
