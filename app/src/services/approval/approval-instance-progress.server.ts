/**
 * 审批实例的进度投影与详情：节点状态、激活明细、查看权限与详情载荷
 *
 * 进度全部由 `approval_node_run` 与令牌实时推导（实例行不再存 currentNodeId），
 * 因此本模块只读不写，供处理页、详情页与开放 API 共用。
 */

import {
	type ApprovalFlowConfig,
	diffFlowValues,
	type FlowFieldChange,
	type FlowFieldDescriptor,
	type FlowNodeRun,
	type FlowProgress,
	type FlowTaskView,
	flowNodeById,
} from "@fsdx/approval/schema";
import type { FormSchema, JsonValue } from "@fsdx/form-engine/schema";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "#/db/index";
import {
	approvalNodeRun,
	approvalRecord,
	approvalTask,
	approvalToken,
	clientUser,
	formInstance,
} from "#/db/schema";
import { getClientUserBriefs } from "#/services/client-user/client-user.server";
import { resolveFieldAccessMap } from "#/services/form-engine/form-permission.server";
import { APPROVAL_SUBJECT_TYPES } from "./approval.constants";
import {
	type ApprovalInstanceRow,
	getApprovalInstanceRow,
	parseFlowSnapshot,
} from "./approval-instance-core.server";
import {
	ensureApprovalSubjectAdapters,
	getApprovalSubjectAdapter,
} from "./approval-subject.server";

/** 变更的对外形态：值限定为 JsonValue，保证 SFn 序列化通过 */
export interface ApprovalChangeView {
	readonly fieldKey: string;
	readonly label: string;
	readonly kind: "added" | "removed" | "changed";
	readonly before: JsonValue | null;
	readonly after: JsonValue | null;
}

/** 纯函数结果转对外形态 */
function toChangeViews(
	changes: readonly FlowFieldChange[],
): ApprovalChangeView[] {
	return changes.map((item) => ({
		fieldKey: item.fieldKey,
		label: item.label,
		kind: item.kind,
		before: (item.before as JsonValue | null) ?? null,
		after: (item.after as JsonValue | null) ?? null,
	}));
}

/** 详情：供处理页/详情页一次取全 */
export interface ApprovalInstanceDetail {
	instance: ApprovalInstanceRow;
	flow: ApprovalFlowConfig;
	fields: FlowFieldDescriptor[];
	/** refId → 文案：引用字段展示用 */
	refLabels: Record<string, string>;
	baseValues: Record<string, JsonValue>;
	currentValues: Record<string, JsonValue>;
	changes: ApprovalChangeView[];
	nodeRuns: FlowNodeRun[];
	tasks: Array<FlowTaskView & { kind: "approve" | "cc"; nodeName: string }>;
	records: Array<{
		id: string;
		nodeId: string | null;
		nodeName: string | null;
		round: number;
		action: string;
		actorName: string | null;
		actorKind: string;
		targetUserName: string | null;
		comment: string | null;
		attachmentIds: string[];
		changes: ApprovalChangeView[];
		createdAt: Date;
	}>;
	progress: FlowProgress;
	/** 表单主体的 schema：详情页按原表单渲染（非表单主体为 null） */
	subjectSchema: FormSchema | null;
	/** 查看者不可见的字段 key：渲染自定义表单时按 hidden 处理 */
	hiddenKeys: string[];
	/** 当前用户可撤回的转交（原任务 id 与转交对象名），无则为空 */
	myRevocableTransfer?: {
		taskId: string;
		targetUserName: string | null;
	} | null;
	/** 当前用户可处理的待办任务 id（无则只读） */
	myTaskIds: string[];
}

/** 进度着色：按本轮的节点运行态与令牌推导，并行与回退重入都据实呈现 */
/** 进度投影：详情载荷与主体摘要共用 */
export function buildProgress(
	instance: ApprovalInstanceRow,
	flow: ApprovalFlowConfig,
	runs: Array<{
		nodeId: string;
		round: number;
		entrySeq: number;
		status: "pending" | "done" | "skipped";
	}>,
	records: Array<{
		nodeId: string | null;
		round: number;
		action: string;
		entrySeq: number;
	}>,
	tokens: Array<{
		nodeId: string;
		round: number;
		entrySeq: number;
		state: "waiting" | "consumed" | "cancelled";
	}>,
): FlowProgress {
	const roundTokens = tokens.filter((token) => token.round === instance.round);
	const activeNodeIds = [
		...new Set(
			roundTokens
				.filter((token) => token.state === "waiting")
				.map((token) => token.nodeId),
		),
	];
	const activeSet = new Set(activeNodeIds);

	const activations: Array<{
		nodeId: string;
		entrySeq: number;
		state: FlowProgress["nodeStates"][string];
	}> = [];
	const nodeStates: Record<string, FlowProgress["nodeStates"][string]> = {};
	const activationSeq = new Map<string, number>();

	for (const run of runs) {
		if (run.round !== instance.round) continue;
		const state =
			run.status === "skipped"
				? "skipped"
				: run.status === "done"
					? "done"
					: activeSet.has(run.nodeId)
						? "current"
						: "pending";
		activations.push({ nodeId: run.nodeId, entrySeq: run.entrySeq, state });
		// 同一节点多次进入时，取最近一次激活作为节点级状态
		const known = activationSeq.get(run.nodeId) ?? -1;
		if (run.entrySeq >= known) {
			activationSeq.set(run.nodeId, run.entrySeq);
			nodeStates[run.nodeId] = state;
		}
	}

	if (instance.result === "rejected") {
		const rejectedNodeId = [...records]
			.reverse()
			.find(
				(record) =>
					record.round === instance.round && record.action === "reject",
			)?.nodeId;
		if (rejectedNodeId) nodeStates[rejectedNodeId] = "rejected";
	}
	if (instance.result === "approved") {
		for (const node of flow.nodes) {
			if (node.kind === "end") nodeStates[node.id] = "done";
		}
	}
	const edgeStates: Record<string, "taken" | "skipped"> = {};
	for (const edge of flow.edges) {
		if (nodeStates[edge.source] === "done" && nodeStates[edge.target]) {
			edgeStates[edge.id] = "taken";
		}
	}
	return {
		currentNodeId: activeNodeIds[0] ?? null,
		activeNodeIds,
		nodeStates,
		edgeStates,
		activations,
	};
}

/** 实例详情：处理页与详情页共用 */
export async function getApprovalInstanceDetail(
	instanceId: string,
	viewer: { userId: string },
): Promise<ApprovalInstanceDetail> {
	const instance = await getApprovalInstanceRow(instanceId);
	if (!instance) throw new Error("审批单据不存在");
	const flow = parseFlowSnapshot(instance.flowSnapshot);

	const [runRows, taskRows, recordRows, tokenRows] = await Promise.all([
		db
			.select()
			.from(approvalNodeRun)
			.where(eq(approvalNodeRun.instanceId, instanceId))
			.orderBy(approvalNodeRun.round, approvalNodeRun.startedAt),
		db
			.select()
			.from(approvalTask)
			.where(eq(approvalTask.instanceId, instanceId))
			.orderBy(approvalTask.createdAt),
		db
			.select()
			.from(approvalRecord)
			.where(eq(approvalRecord.instanceId, instanceId))
			.orderBy(approvalRecord.createdAt),
		db
			.select({
				nodeId: approvalToken.nodeId,
				round: approvalToken.round,
				entrySeq: approvalToken.entrySeq,
				state: approvalToken.state,
			})
			.from(approvalToken)
			.where(eq(approvalToken.instanceId, instanceId))
			.orderBy(approvalToken.createdAt),
	]);

	await ensureApprovalSubjectAdapters();
	const adapter = getApprovalSubjectAdapter(instance.subjectType);
	const described = adapter ? await adapter.describe(instance.subjectId) : null;
	let fields = described?.fields ?? [];
	let refLabels: Record<string, string> = described?.refLabels ?? {};
	let baseValues: Record<string, JsonValue> = instance.baseSnapshot;
	let currentValues: Record<string, JsonValue> = instance.currentSnapshot;
	let hiddenKeys = new Set<string>();
	let subjectSchema: FormSchema | null = null;

	// 字段级权限：审批人/查看者角色中 hidden 的字段不出现在详情与对比里
	if (
		instance.subjectType === APPROVAL_SUBJECT_TYPES.FORM_INSTANCE &&
		adapter
	) {
		const [form] = await db
			.select({
				definitionId: formInstance.definitionId,
				schemaSnapshot: formInstance.schemaSnapshot,
			})
			.from(formInstance)
			.where(eq(formInstance.id, instance.subjectId))
			.limit(1);
		if (form) {
			subjectSchema = form.schemaSnapshot;
			const [viewer_roles] = await db
				.select({ roleIds: clientUser.clientRoleIds })
				.from(clientUser)
				.where(eq(clientUser.id, viewer.userId))
				.limit(1);
			const access = await resolveFieldAccessMap({
				definitionId: form.definitionId,
				roleIds: viewer_roles?.roleIds ?? [],
			});
			fields = fields.filter((field) => access[field.key] !== "hidden");
			hiddenKeys = new Set(
				Object.keys(access).filter((key) => access[key] === "hidden"),
			);
			const strip = (
				values: Record<string, JsonValue>,
			): Record<string, JsonValue> =>
				Object.fromEntries(
					Object.entries(values).filter(([key]) => access[key] !== "hidden"),
				);
			baseValues = strip(baseValues);
			currentValues = strip(currentValues);
			// 引用标签也只保留可见字段里出现过的 refId
			const visibleRefIds = new Set<string>();
			const collect = (value: JsonValue): void => {
				if (typeof value === "string") visibleRefIds.add(value);
				else if (Array.isArray(value)) value.forEach(collect);
				else if (value && typeof value === "object") {
					Object.values(value).forEach(collect);
				}
			};
			for (const values of [baseValues, currentValues]) {
				Object.values(values).forEach(collect);
			}
			refLabels = Object.fromEntries(
				Object.entries(refLabels).filter(([refId]) => visibleRefIds.has(refId)),
			);
		}
	}

	const nodeNameOf = (nodeId: string | null): string | null => {
		if (!nodeId) return null;
		const node = flowNodeById(flow, nodeId);
		return node ? (node.name ?? node.id) : nodeId;
	};

	const userIds = new Set<string>();
	for (const task of taskRows)
		if (task.assigneeId) userIds.add(task.assigneeId);
	for (const record of recordRows) {
		if (record.actorId) userIds.add(record.actorId);
		if (record.targetUserId) userIds.add(record.targetUserId);
	}
	const briefs = await getClientUserBriefs([...userIds], {
		revealContact: false,
	});
	const nameOf = (id: string | null): string | null =>
		id ? (briefs[id]?.username ?? null) : null;

	const tasks = taskRows.map((task) => ({
		id: task.id,
		nodeId: task.nodeId,
		nodeName: nodeNameOf(task.nodeId) ?? task.nodeId,
		round: task.round,
		entrySeq: task.entrySeq,
		kind: task.kind,
		status: task.status,
		assigneeId: task.assigneeId,
		assigneeName: nameOf(task.assigneeId),
		assigneeExternalId: task.assigneeExternal?.externalId ?? null,
		dueAt: task.dueAt ? task.dueAt.toISOString() : null,
		completedAt: task.completedAt ? task.completedAt.toISOString() : null,
	}));

	const records = recordRows.map((record) => ({
		id: record.id,
		nodeId: record.nodeId,
		nodeName: nodeNameOf(record.nodeId),
		round: record.round,
		action: record.action,
		actorName: record.actorName ?? nameOf(record.actorId),
		actorKind: record.actorKind,
		targetUserName: nameOf(record.targetUserId),
		comment: record.comment,
		attachmentIds: record.attachmentIds ?? [],
		changes: toChangeViews(
			(record.changes ?? []).filter(
				(change) => !hiddenKeys.has(change.fieldKey),
			),
		),
		createdAt: record.createdAt,
	}));

	const myTaskIds = taskRows
		.filter(
			(task) =>
				task.assigneeId === viewer.userId &&
				task.kind === "approve" &&
				task.status === "pending",
		)
		.map((task) => task.id);

	// 可撤回的转交：本轮由我发起、且转交出去的任务还没被处理
	// 必须带上 entry_seq：节点被回退重入后，缺它会把旧转交记录匹配到新激活的待处理任务，
	// 前端显示「可撤回」而实际撤回按 entrySeq 精确匹配会报「已处理」
	const [revocable] = await db
		.select({
			taskId: approvalRecord.taskId,
			targetUserId: approvalRecord.targetUserId,
		})
		.from(approvalRecord)
		.innerJoin(
			approvalTask,
			and(
				eq(approvalTask.instanceId, approvalRecord.instanceId),
				eq(approvalTask.nodeId, approvalRecord.nodeId),
				eq(approvalTask.round, approvalRecord.round),
				eq(approvalTask.entrySeq, approvalRecord.entrySeq),
				eq(approvalTask.assigneeId, approvalRecord.targetUserId),
				eq(approvalTask.status, "pending"),
			),
		)
		.where(
			and(
				eq(approvalRecord.instanceId, instance.id),
				eq(approvalRecord.action, "transfer"),
				eq(approvalRecord.round, instance.round),
				eq(approvalRecord.actorId, viewer.userId),
			),
		)
		.limit(1);
	const myRevocableTransfer = revocable?.taskId
		? {
				taskId: revocable.taskId,
				targetUserName: revocable.targetUserId
					? (briefs[revocable.targetUserId]?.username ?? null)
					: null,
			}
		: null;

	return {
		instance,
		flow,
		fields,
		refLabels,
		baseValues,
		currentValues,
		changes: toChangeViews(diffFlowValues(fields, baseValues, currentValues)),
		nodeRuns: runRows.map((run) => ({
			nodeId: run.nodeId,
			round: run.round,
			entrySeq: run.entrySeq,
			status: run.status,
			startedAt: run.startedAt ? run.startedAt.toISOString() : null,
			finishedAt: run.finishedAt ? run.finishedAt.toISOString() : null,
			skipReason: run.skipReason,
		})),
		tasks,
		records,
		progress: buildProgress(instance, flow, runRows, recordRows, tokenRows),
		subjectSchema,
		hiddenKeys: [...hiddenKeys],
		myRevocableTransfer,
		myTaskIds,
	};
}

/** 查看权限：发起人 / 任务归属人 / 参与过处理 / 抄送人 */
export async function assertCanViewApproval(input: {
	instanceId: string;
	userId: string;
	canAdmin?: boolean;
}): Promise<ApprovalInstanceRow> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (input.canAdmin) return instance;
	if (instance.submitterId === input.userId) return instance;
	const [task] = await db
		.select({ id: approvalTask.id })
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.instanceId, instance.id),
				eq(approvalTask.assigneeId, input.userId),
			),
		)
		.limit(1);
	if (task) return instance;
	const [record] = await db
		.select({ id: approvalRecord.id })
		.from(approvalRecord)
		.where(
			and(
				eq(approvalRecord.instanceId, instance.id),
				eq(approvalRecord.actorId, input.userId),
			),
		)
		.limit(1);
	if (record) return instance;
	throw new Error("无权查看该审批单据");
}

/** 取实例本轮活跃节点（等待中的令牌所在节点），按创建顺序去重 */
export async function listActiveNodeIds(
	instanceId: string,
	round: number,
): Promise<string[]> {
	const rows = await db
		.select({ nodeId: approvalToken.nodeId })
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, instanceId),
				eq(approvalToken.round, round),
				eq(approvalToken.state, "waiting"),
			),
		)
		.orderBy(approvalToken.createdAt);
	return [...new Set(rows.map((row) => row.nodeId))];
}

/** 批量取实例本轮活跃节点：列表投影用，避免逐行查询 */
export async function loadActiveNodeIdMap(
	instanceIds: readonly string[],
): Promise<Map<string, string[]>> {
	const map = new Map<string, string[]>();
	if (instanceIds.length === 0) return map;
	const rows = await db
		.select({
			instanceId: approvalToken.instanceId,
			nodeId: approvalToken.nodeId,
		})
		.from(approvalToken)
		.where(
			and(
				inArray(approvalToken.instanceId, [...instanceIds]),
				eq(approvalToken.state, "waiting"),
			),
		)
		.orderBy(approvalToken.createdAt);
	for (const row of rows) {
		const list = map.get(row.instanceId) ?? [];
		if (!list.includes(row.nodeId)) list.push(row.nodeId);
		map.set(row.instanceId, list);
	}
	return map;
}
