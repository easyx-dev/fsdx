/**
 * 审批实例的状态流转：启动、重提、撤回、终止、挂起与恢复
 *
 * 状态双轨：实例只记 running / suspended / finished，结束原因在 result 上；
 * 重提复用同一实例（round + 1）并重置本轮基线快照，时间线跨轮完整保留。
 * 终态回写（主体结论合并 / 业务回写 / webhook）在 approval-instance-outcome.server.ts。
 */

import {
	type ApprovalFlowConfig,
	diffFlowValues,
	type FlowFieldDescriptor,
	parseApprovalFlow,
} from "@fsdx/approval/schema";
import type { JsonValue } from "@fsdx/form-engine/schema";
import { and, eq } from "drizzle-orm";
import { db, type Tx, withTransaction } from "#/db/index";
import {
	type ApprovalExternalActor,
	type ApprovalSubmitterKind,
	approvalInstance,
	approvalTask,
} from "#/db/schema";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import {
	advanceFrom,
	buildEngineSession,
	type EngineSession,
	finishInstance,
	insertRecord,
} from "./approval-engine.server";
import { getPublishedFlow, resolveBinding } from "./approval-flow.server";
import {
	type ApprovalInstanceRow,
	getApprovalInstanceBySubject,
	getApprovalInstanceRow,
	parseFlowSnapshot,
} from "./approval-instance-core.server";
import { syncOutcome } from "./approval-instance-outcome.server";
import { flushApprovalOutbox } from "./approval-notify.server";
import {
	type ApprovalSubjectSnapshot,
	ensureApprovalSubjectAdapters,
	getApprovalSubjectAdapter,
} from "./approval-subject.server";

/** 启动审批入参 */
export interface StartApprovalInput {
	/** 允许同一主体并发多条流程；缺省时同主体已有在途流程则复用它 */
	allowMultiple?: boolean;
	subjectType: string;
	subjectId: string;
	/** 绑定键：表单场景传表单定义 id，缺省回退 subjectId */
	bindingKey?: string;
	/** 显式指定流程（外部系统创建时使用） */
	flowId?: string;
	submitterId?: string | null;
	submitterKind: ApprovalSubmitterKind;
	submitterName?: string;
	submitterExternal?: ApprovalExternalActor;
	externalApprovers?: string[];
	idempotencyKey?: string;
	callbackUrl?: string;
	callbackClientId?: string;
	/** 外部主体自带快照（无适配器时使用） */
	subjectSnapshot?: {
		title: string;
		url?: string;
		values: Record<string, JsonValue>;
		fields: FlowFieldDescriptor[];
		revision?: string;
	};
}

/** 组装推进会话 */
function buildSession(input: {
	tx: Tx;
	instance: ApprovalInstanceRow;
	flow: ApprovalFlowConfig;
	fields: FlowFieldDescriptor[];
	actorKind: EngineSession["actorKind"];
	actorId: string | null;
	actorName?: string;
	externalApprovers?: readonly string[];
}): EngineSession {
	return buildEngineSession({
		tx: input.tx,
		instance: input.instance,
		flow: input.flow,
		subjectFields: input.fields,
		actorKind: input.actorKind,
		actorId: input.actorId,
		actorName: input.actorName,
		externalApprovers: input.externalApprovers,
	});
}

/** 取开始节点 id */
function startNodeIdOf(flow: ApprovalFlowConfig): string {
	const start = flow.nodes.find((node) => node.kind === "start");
	if (!start) throw new Error("流程缺少开始节点");
	return start.id;
}

/**
 * 启动审批实例
 *
 * 无启用的绑定时返回 null（表单直接提交为无审批业务）；有绑定但流程未发布也返回 null，
 * 由调用方按「无审批流」处理。启动失败（审批人解析为空且策略为 error）会抛出，
 * 与提交同一事务回滚，不产生「已提交但无人审批」的僵尸单。
 */
export async function startApprovalInstance(
	input: StartApprovalInput,
): Promise<ApprovalInstanceRow | null> {
	if (input.idempotencyKey) {
		const [existing] = await db
			.select()
			.from(approvalInstance)
			.where(
				and(
					eq(approvalInstance.idempotencyKey, input.idempotencyKey),
					// 幂等键按调用方隔离：不同接入应用用同一键不应互相取到对方单据
					input.callbackClientId
						? eq(approvalInstance.callbackClientId, input.callbackClientId)
						: undefined,
				),
			)
			.limit(1);
		if (existing) return existing;
	}

	let flowRef: {
		flowId: string;
		version: number;
		config: ApprovalFlowConfig;
	} | null = null;
	if (input.flowId) {
		flowRef = await getPublishedFlow(input.flowId);
	} else {
		const binding = await resolveBinding({
			subjectType: input.subjectType,
			subjectId: input.bindingKey ?? input.subjectId,
		});
		// 明确关闭审批的绑定：不发起，也不回落该类型的默认流程
		if (binding?.kind === "flow") {
			flowRef = await getPublishedFlow(binding.flowId);
		} else if (binding?.kind === "none") {
			return null;
		}
	}
	if (!flowRef) return null;

	if (!input.allowMultiple) {
		const existing = await getApprovalInstanceBySubject({
			subjectType: input.subjectType,
			subjectId: input.subjectId,
		});
		// 同一主体同一时刻只跑一条流程，重复提交直接复用，避免出现「两条都在审」
		if (existing && existing.status !== "finished") return existing;
	}

	await ensureApprovalSubjectAdapters();
	const adapter = getApprovalSubjectAdapter(input.subjectType);
	if (!adapter && !input.subjectSnapshot) {
		throw new Error(`未接入审批主体类型：${input.subjectType}`);
	}
	const snapshot: ApprovalSubjectSnapshot =
		input.subjectSnapshot ??
		(await (adapter as NonNullable<typeof adapter>).describe(input.subjectId));
	const parsed = parseApprovalFlow(flowRef.config);
	if (!parsed.ok) {
		throw new Error(
			`流程定义不合法：${parsed.issues.map((item) => item.message).join("；")}`,
		);
	}

	const result = await withTransaction(async (tx) => {
		const [row] = await tx
			.insert(approvalInstance)
			.values({
				flowId: flowRef.flowId,
				flowVersion: flowRef.version,
				flowSnapshot: parsed.config,
				subjectType: input.subjectType,
				subjectId: input.subjectId,
				subjectTitle: snapshot.title,
				subjectUrl: snapshot.url,
				baseSnapshot: snapshot.values,
				currentSnapshot: snapshot.values,
				subjectRevision: snapshot.revision,
				submitterId: input.submitterId ?? null,
				submitterKind: input.submitterKind,
				submitterExternal: input.submitterExternal,
				externalApprovers: input.externalApprovers,
				status: "running",
				round: 1,
				idempotencyKey: input.idempotencyKey,
				callbackUrl: input.callbackUrl,
				callbackClientId: input.callbackClientId,
			})
			.returning();

		const session = buildSession({
			tx,
			instance: row,
			flow: parsed.config,
			fields: snapshot.fields,
			actorKind: input.submitterKind,
			actorId: input.submitterId ?? null,
			actorName: input.submitterName ?? input.submitterExternal?.name,
			externalApprovers: input.externalApprovers,
		});
		await insertRecord(session, {
			action: "submit",
			nodeId: null,
			comment: null,
		});
		await advanceFrom(session, startNodeIdOf(parsed.config));
		// 与实例创建同事务回写「审批中」，避免提交后崩溃导致表单停在 submitted
		if (session.instance.status === "running") {
			await adapter?.applyRunning?.(input.subjectId, {
				instanceId: session.instance.id,
				round: session.instance.round,
				actorId: input.submitterId ?? null,
				actorKind: input.submitterKind,
				executor: tx,
			});
		}
		return { instance: session.instance, outbox: session.outbox };
	});

	await flushApprovalOutbox(result.outbox);
	await syncOutcome(result.instance);

	logCrud(
		{
			id: input.submitterId ?? "",
			username:
				input.submitterName ?? input.submitterExternal?.name ?? "外部系统",
		},
		"approval",
		"submit",
		{ id: result.instance.id, name: result.instance.subjectTitle },
		{
			targetType: "approval_instance",
			operatorType: input.submitterKind === "admin" ? "admin" : "client",
		},
	);
	return result.instance;
}

/** 重提：仅发起人对被退回/已撤回的实例，从开始节点重走（round + 1） */
export async function resubmitApprovalInstance(input: {
	instanceId: string;
	actorId: string | null;
	actorName?: string;
	comment?: string;
}): Promise<ApprovalInstanceRow> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (instance.status !== "finished") throw new Error("该单据仍在审批中");
	if (instance.result !== "returned" && instance.result !== "withdrawn") {
		throw new Error("只有被退回或已撤回的单据可以重新提交");
	}
	if (instance.submitterKind !== "client" || !instance.submitterId) {
		throw new Error("仅表单发起人可重新提交");
	}
	if (input.actorId !== instance.submitterId) {
		throw new Error("只能重新提交自己发起的单据");
	}

	const adapter = getApprovalSubjectAdapter(instance.subjectType);
	if (!adapter) throw new Error(`未接入审批主体类型：${instance.subjectType}`);
	const snapshot = await adapter.describe(instance.subjectId);
	const flowParsed = parseApprovalFlow(instance.flowSnapshot);
	if (!flowParsed.ok) throw new Error("流程快照不合法，无法重提");
	const changes = diffFlowValues(
		snapshot.fields,
		instance.baseSnapshot,
		snapshot.values,
	);

	const nextRound = instance.round + 1;
	const result = await withTransaction(async (tx) => {
		const [updated] = await tx
			.update(approvalInstance)
			.set({
				baseSnapshot: snapshot.values,
				currentSnapshot: snapshot.values,
				subjectTitle: snapshot.title,
				subjectUrl: snapshot.url,
				subjectRevision: snapshot.revision,
				status: "running",
				result: null,
				round: nextRound,
				submittedAt: new Date(),
				completedAt: null,
				outcomeSyncError: null,
				updatedAt: new Date(),
			})
			.where(eq(approvalInstance.id, instance.id))
			.returning();

		const session = buildSession({
			tx,
			instance: updated,
			flow: flowParsed.config,
			fields: snapshot.fields,
			actorKind: "client",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertRecord(session, {
			action: "resubmit",
			nodeId: null,
			comment: input.comment,
			changes,
			snapshotAfter: snapshot.values,
		});
		await advanceFrom(session, startNodeIdOf(flowParsed.config));
		if (session.instance.status === "running") {
			await adapter.applyRunning?.(instance.subjectId, {
				instanceId: session.instance.id,
				round: session.instance.round,
				actorId: input.actorId,
				actorKind: "client",
				executor: tx,
			});
		}
		return { instance: session.instance, outbox: session.outbox };
	});

	await flushApprovalOutbox(result.outbox);
	await syncOutcome(result.instance);
	logCrud(
		{ id: input.actorId ?? null, username: input.actorName ?? "" },
		"approval",
		"resubmit",
		{ id: instance.id, name: snapshot.title },
		{ targetType: "approval_instance", operatorType: "client" },
	);
	return result.instance;
}

/** 撤回：仅发起人、且本轮没有任何节点处理记录 */
export async function withdrawApprovalInstance(input: {
	instanceId: string;
	actorId: string;
	actorName?: string;
	comment?: string;
}): Promise<void> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (instance.status !== "running") throw new Error("该单据已结束，不能撤回");
	if (instance.submitterId !== input.actorId)
		throw new Error("只能撤回自己发起的单据");

	const policy =
		parseFlowSnapshot(instance.flowSnapshot).withdrawPolicy ?? "strict";
	if (policy === "strict") {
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
	}

	const outbox = await withTransaction(async (tx) => {
		const session = buildSession({
			tx,
			instance,
			flow: parseFlowSnapshot(instance.flowSnapshot),
			fields: [],
			actorKind: "client",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertRecord(session, {
			action: "withdraw",
			comment: input.comment,
		});
		await finishInstance(session, "withdrawn");
		return session.outbox;
	});
	await flushApprovalOutbox(outbox);
	const latest = await getApprovalInstanceRow(instance.id);
	if (latest) await syncOutcome(latest);
	logCrud(
		{ id: input.actorId, username: input.actorName ?? "" },
		"approval",
		"withdraw",
		{ id: instance.id, name: instance.subjectTitle },
		{ targetType: "approval_instance", operatorType: "client" },
	);
}

/**
 * 终止：审批管理员 / 应用令牌操作，必须填写原因
 *
 * actorId 允许为空：应用令牌不是用户，不把应用 id 写进用户 id 字段，
 * 操作人只能通过 actorName（「应用令牌 <名称>」）识别。
 */
export async function cancelApprovalInstance(input: {
	instanceId: string;
	actorId: string | null;
	actorName: string;
	reason: string;
}): Promise<void> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (instance.status !== "running") throw new Error("该单据已结束");
	if (!input.reason.trim()) throw new Error("终止必须填写原因");

	const outbox = await withTransaction(async (tx) => {
		const session = buildSession({
			tx,
			instance,
			flow: parseFlowSnapshot(instance.flowSnapshot),
			fields: [],
			actorKind: "admin",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertRecord(session, {
			action: "cancel",
			comment: input.reason,
		});
		await finishInstance(session, "canceled");
		return session.outbox;
	});
	await flushApprovalOutbox(outbox);
	const latest = await getApprovalInstanceRow(instance.id);
	if (latest) await syncOutcome(latest);
	logCrud(
		{ id: input.actorId ?? null, username: input.actorName },
		"approval",
		"cancel",
		{ id: instance.id, name: instance.subjectTitle },
		{
			targetType: "approval_instance",
			operatorType: "admin",
			detail: { reason: input.reason },
		},
	);
}

/**
 * 挂起：暂停处理、超时决议与催办，恢复后从原位置继续
 *
 * 令牌与任务都保留，因此恢复不需要重放推进，避免出现「挂起即重算」的歧义。
 */
export async function suspendApprovalInstance(input: {
	instanceId: string;
	actorId: string | null;
	actorName: string;
	reason: string;
}): Promise<void> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (instance.status !== "running") {
		throw new Error("只有运行中的单据可以挂起");
	}
	const outbox = await withTransaction(async (tx) => {
		const [locked] = await tx
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, instance.id))
			.for("update");
		if (locked?.status !== "running") {
			throw new Error("只有运行中的单据可以挂起");
		}
		const now = new Date();
		await tx
			.update(approvalInstance)
			.set({
				status: "suspended",
				suspendedAt: now,
				suspendReason: input.reason,
				updatedAt: now,
			})
			.where(eq(approvalInstance.id, instance.id));
		const session = buildEngineSession({
			tx,
			instance: { ...locked, status: "suspended" },
			flow: parseFlowSnapshot(locked.flowSnapshot),
			actorKind: "admin",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertRecord(session, {
			action: "suspend",
			comment: input.reason,
		});
		return session.outbox;
	});
	await flushApprovalOutbox(outbox);
	logCrud(
		{ id: input.actorId ?? null, username: input.actorName },
		"approval",
		"suspend",
		{ id: instance.id, name: instance.subjectTitle },
		{
			targetType: "approval_instance",
			operatorType: "admin",
			detail: { reason: input.reason },
		},
	);
}

/** 恢复：把挂起的单据置回运行中，待办与超时计时随之继续 */
export async function resumeApprovalInstance(input: {
	instanceId: string;
	actorId: string | null;
	actorName: string;
}): Promise<void> {
	const instance = await getApprovalInstanceRow(input.instanceId);
	if (!instance) throw new Error("审批单据不存在");
	if (instance.status !== "suspended") {
		throw new Error("只有已挂起的单据可以恢复");
	}
	const outbox = await withTransaction(async (tx) => {
		const [locked] = await tx
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, instance.id))
			.for("update");
		if (locked?.status !== "suspended") {
			throw new Error("只有已挂起的单据可以恢复");
		}
		await tx
			.update(approvalInstance)
			.set({
				status: "running",
				suspendedAt: null,
				suspendReason: null,
				updatedAt: new Date(),
			})
			.where(eq(approvalInstance.id, instance.id));
		const session = buildEngineSession({
			tx,
			instance: { ...locked, status: "running" },
			flow: parseFlowSnapshot(locked.flowSnapshot),
			actorKind: "admin",
			actorId: input.actorId,
			actorName: input.actorName,
		});
		await insertRecord(session, { action: "resume" });
		return session.outbox;
	});
	await flushApprovalOutbox(outbox);
	logCrud(
		{ id: input.actorId ?? null, username: input.actorName },
		"approval",
		"resume",
		{ id: instance.id, name: instance.subjectTitle },
		{ targetType: "approval_instance", operatorType: "admin" },
	);
}
