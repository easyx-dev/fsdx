/**
 * 开放 API（审批域）门面：按令牌类型收口业务口径
 *
 * 用户令牌：一律以令牌绑定的用户身份行事（发起人固定为本人、只能看/办自己的单据与任务）；
 * 应用令牌：等价系统管理员，可指定提交人、查全量、代办任务、强制终止。
 */

import type { FlowFieldDescriptor } from "@fsdx/approval/schema";
import type { JsonValue } from "@fsdx/form-engine/schema";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db/index";
import { approvalTask } from "#/db/schema";
import type { ApiSubject } from "#/services/api-client/api-client.tokens.server";
import { OpenApiError } from "#/services/api-client/api-response.server";
import { getClientUserForAuth } from "#/services/client-auth/client-auth.server";
import { getClientUserBriefs } from "#/services/client-user/client-user.server";
import { APPROVAL_SUBJECT_TYPES } from "./approval.constants";
import { withdrawExternalApproval } from "./approval-external.server";
import {
	assertCanViewApproval,
	cancelApprovalInstance,
	getApprovalInstanceForEnterprise,
	getApprovalInstanceRow,
	listActiveNodeIds,
	listApprovalInstancesForAdmin,
	listMyApprovalInstances,
	loadActiveNodeIdMap,
	resumeApprovalInstance,
	startApprovalInstance,
	suspendApprovalInstance,
	withdrawApprovalInstance,
} from "./approval-instance.server";
import type {
	appInstanceCreateSchema,
	appInstanceQuerySchema,
	appTaskQuerySchema,
	instanceCancelSchema,
	instanceDetailSchema,
	instanceSuspendSchema,
	instanceWithdrawSchema,
	taskActionSchema,
	taskBatchActionSchema,
	userInstanceCreateSchema,
} from "./approval-open.schemas";
import {
	decideApprovalTask,
	decideApprovalTasksBatch,
	listApprovalTasksForAdmin,
	listPendingApprovalTasksForUser,
	type TaskDecisionAction,
} from "./approval-task.server";

/** 单据列表投影：当前节点由活跃令牌推导，不作为实例列存储 */
function projectInstance(
	row: {
		id: string;
		subjectType: string;
		subjectId: string;
		subjectTitle: string;
		status: string;
		result: string | null;
		round: number;
		submittedAt: Date;
		completedAt: Date | null;
	},
	activeNodeIds: readonly string[] = [],
) {
	return {
		id: row.id,
		subjectType: row.subjectType,
		subjectId: row.subjectId,
		title: row.subjectTitle,
		status: row.status,
		result: row.result,
		round: row.round,
		currentNodeId: activeNodeIds[0] ?? null,
		activeNodeIds,
		submittedAt: row.submittedAt.toISOString(),
		completedAt: row.completedAt ? row.completedAt.toISOString() : null,
	};
}

/** 外部主体必须自带快照（title / values / fields） */
function assertExternalSnapshot(input: {
	subjectType: string;
	title?: string;
	values?: Record<string, unknown>;
	fields?: unknown[];
}): void {
	if (input.subjectType !== APPROVAL_SUBJECT_TYPES.EXTERNAL) return;
	if (!input.title || !input.values || !input.fields) {
		throw new OpenApiError(
			"INVALID_PARAMS",
			"外部主体必须提供 title / values / fields 快照",
		);
	}
}

/** 启动审批并投影结果 */
async function startAndProject(input: {
	subject: ApiSubject;
	body: z.infer<typeof userInstanceCreateSchema>;
	submitter: {
		id: string | null;
		kind: "client" | "external";
		name?: string;
		external?: { externalId: string; name?: string };
		externalApprovers?: string[];
	};
	idempotencyKey?: string;
}) {
	assertExternalSnapshot(input.body);
	const isExternalSubject =
		input.body.subjectType === APPROVAL_SUBJECT_TYPES.EXTERNAL;
	const instance = await startApprovalInstance({
		subjectType: input.body.subjectType,
		subjectId: input.body.subjectId,
		bindingKey: input.body.bindingKey,
		flowId: input.body.flowId,
		submitterId: input.submitter.id,
		submitterKind: input.submitter.kind,
		submitterName: input.submitter.name,
		submitterExternal: input.submitter.external,
		externalApprovers: input.submitter.externalApprovers,
		callbackUrl: input.body.callbackUrl,
		callbackClientId: input.subject.appId,
		idempotencyKey: input.idempotencyKey,
		subjectSnapshot: isExternalSubject
			? {
					title: input.body.title ?? input.body.subjectId,
					url: input.body.url,
					values: (input.body.values ?? {}) as Record<string, JsonValue>,
					fields: (input.body.fields ?? []) as FlowFieldDescriptor[],
				}
			: undefined,
	});
	if (!instance) {
		throw new OpenApiError(
			"NOT_FOUND",
			"未找到可用的审批流程（检查绑定与发布状态）",
		);
	}
	const activeNodeIds = await listActiveNodeIds(instance.id, instance.round);
	return {
		id: instance.id,
		status: instance.status,
		result: instance.result,
		currentNodeId: activeNodeIds[0] ?? null,
		activeNodeIds,
		round: instance.round,
	};
}

/** 用户令牌：创建审批（发起人固定为令牌用户） */
export async function createUserApprovalInstance(
	subject: ApiSubject,
	body: z.infer<typeof userInstanceCreateSchema>,
	idempotencyKey?: string,
) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	return startAndProject({
		subject,
		body,
		idempotencyKey,
		submitter: {
			id: subject.userId,
			kind: "client",
			name: subject.username,
		},
	});
}

/** 应用令牌：创建审批（必须指定站内提交人或外部提交人） */
export async function createAppApprovalInstance(
	subject: ApiSubject,
	body: z.infer<typeof appInstanceCreateSchema>,
	idempotencyKey?: string,
) {
	if (body.submitterId && body.submitterExternalId) {
		throw new OpenApiError(
			"INVALID_PARAMS",
			"submitterId 与 submitterExternalId 只能二选一",
		);
	}
	if (body.submitterId) {
		const user = await getClientUserForAuth(body.submitterId);
		if (!user.success) {
			throw new OpenApiError("INVALID_PARAMS", "提交人不存在或已停用");
		}
		return startAndProject({
			subject,
			body,
			idempotencyKey,
			submitter: { id: user.id, kind: "client", name: user.username },
		});
	}
	if (body.submitterExternalId) {
		return startAndProject({
			subject,
			body,
			idempotencyKey,
			submitter: {
				id: null,
				kind: "external",
				name: body.submitterName ?? body.submitterExternalId,
				external: {
					externalId: body.submitterExternalId,
					name: body.submitterName,
				},
				externalApprovers: body.externalApprovers,
			},
		});
	}
	throw new OpenApiError(
		"INVALID_PARAMS",
		"应用令牌创建审批必须指定 submitterId 或 submitterExternalId",
	);
}

/** 用户令牌：我发起的与我待审批的单据 */
export async function queryUserApprovalInstances(subject: ApiSubject) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	const [created, pending] = await Promise.all([
		listMyApprovalInstances({ userId: subject.userId, tab: "created" }),
		listMyApprovalInstances({ userId: subject.userId, tab: "pending" }),
	]);
	const activeMap = await loadActiveNodeIdMap([
		...created.map((row) => row.id),
		...pending.map((row) => row.id),
	]);
	return {
		created: created.map((row) => projectInstance(row, activeMap.get(row.id))),
		pending: pending.map((row) => ({
			...projectInstance(row, activeMap.get(row.id)),
			pendingTaskId: row.pendingTaskId ?? null,
			currentNodeName: row.currentNodeName ?? null,
		})),
	};
}

/** 用户令牌：单据详情（本人可见范围） */
export async function getApprovalInstanceForUser(
	subject: ApiSubject,
	body: z.infer<typeof instanceDetailSchema>,
) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	await assertCanViewApproval({ instanceId: body.id, userId: subject.userId });
	return getApprovalInstanceForEnterprise(body.id);
}

/** 用户令牌：撤回本人发起的单据 */
export async function withdrawApprovalForUser(
	subject: ApiSubject,
	body: z.infer<typeof instanceWithdrawSchema>,
) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	await withdrawApprovalInstance({
		instanceId: body.id,
		actorId: subject.userId,
		actorName: subject.username,
		comment: body.comment,
	});
	return { id: body.id, withdrawn: true };
}

/** 用户令牌：我的待办 */
export async function queryUserApprovalTasks(subject: ApiSubject) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	return { records: await listPendingApprovalTasksForUser(subject.userId) };
}

/** 用户令牌：处理本人名下的任务 */
export async function actApprovalTaskForUser(
	subject: ApiSubject,
	body: z.infer<typeof taskActionSchema>,
) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	const result = await decideApprovalTask({
		taskId: body.taskId,
		action: body.action as TaskDecisionAction,
		actorId: subject.userId,
		actorName: subject.username,
		comment: body.comment,
		attachmentIds: body.attachmentIds,
		fields: body.fields as Record<string, JsonValue> | undefined,
		targetNodeId: body.targetNodeId,
	});
	return { taskId: body.taskId, result };
}

/** 应用令牌：全量单据列表 */
export async function queryAppApprovalInstances(
	_subject: ApiSubject,
	body: z.infer<typeof appInstanceQuerySchema>,
) {
	const result = await listApprovalInstancesForAdmin(body);
	const activeMap = await loadActiveNodeIdMap(
		result.records.map((row) => row.instance.id),
	);
	return {
		total: result.total,
		page: result.page,
		pageSize: result.pageSize,
		records: result.records.map((row) => ({
			...projectInstance(row.instance, activeMap.get(row.instance.id)),
			flowName: row.flowName,
		})),
	};
}

/** 用户令牌：批量处理（单条失败不影响其它，逐条返回结果） */
export async function actApprovalTasksBatchForUser(
	subject: ApiSubject,
	body: z.infer<typeof taskBatchActionSchema>,
) {
	if (!subject.userId) {
		throw new OpenApiError("UNAUTHORIZED", "用户令牌缺少用户身份");
	}
	return decideApprovalTasksBatch({
		taskIds: body.taskIds,
		action: body.action,
		actorId: subject.userId,
		actorName: subject.username ?? "",
		comment: body.comment,
		targetNodeId: body.targetNodeId,
	});
}

/** 应用令牌：批量处理 */
export async function actApprovalTasksBatchForApp(
	_subject: ApiSubject,
	body: z.infer<typeof taskBatchActionSchema>,
) {
	// 记到任务真实审批人名下，审计与站内信口径与站内处理一致
	const results: Array<{ taskId: string; ok: boolean; error?: string }> = [];
	for (const taskId of body.taskIds) {
		try {
			await actApprovalTaskForApp(_subject, {
				taskId,
				action: body.action,
				comment: body.comment,
				targetNodeId: body.targetNodeId,
			});
			results.push({ taskId, ok: true });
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

/** 应用令牌：挂起 */
export async function suspendApprovalForApp(
	subject: ApiSubject,
	body: z.infer<typeof instanceSuspendSchema>,
) {
	await suspendApprovalInstance({
		instanceId: body.id,
		actorId: null,
		actorName: `应用令牌 ${subject.appName}`,
		reason: body.reason,
	});
	return { id: body.id, suspended: true };
}

/** 应用令牌：恢复 */
export async function resumeApprovalForApp(
	subject: ApiSubject,
	body: z.infer<typeof instanceDetailSchema>,
) {
	await resumeApprovalInstance({
		instanceId: body.id,
		actorId: null,
		actorName: `应用令牌 ${subject.appName}`,
	});
	return { id: body.id, resumed: true };
}

/** 应用令牌：任意单据详情（不限归属） */
export async function getApprovalInstanceForApp(
	_subject: ApiSubject,
	body: z.infer<typeof instanceDetailSchema>,
) {
	return getApprovalInstanceForEnterprise(body.id);
}

/** 应用令牌：撤回（受限与站内一致，但不校验调用方归属） */
export async function withdrawApprovalForApp(
	subject: ApiSubject,
	body: z.infer<typeof instanceWithdrawSchema>,
) {
	const instance = await getApprovalInstanceRow(body.id);
	if (!instance) throw new OpenApiError("NOT_FOUND", "审批单据不存在");
	if (instance.submitterExternal?.externalId) {
		await withdrawExternalApproval({
			instanceId: body.id,
			externalId: instance.submitterExternal.externalId,
			clientId: instance.callbackClientId ?? subject.appId,
			comment: body.comment,
			skipClientCheck: true,
		});
		return { id: body.id, withdrawn: true };
	}
	if (!instance.submitterId) {
		throw new OpenApiError("CONFLICT", "该单据没有可撤回的发起人");
	}
	await withdrawApprovalInstance({
		instanceId: body.id,
		actorId: instance.submitterId,
		actorName: instance.submitterExternal?.name,
		comment: body.comment,
	});
	return { id: body.id, withdrawn: true };
}

/** 应用令牌：强制终止 */
export async function cancelApprovalForApp(
	subject: ApiSubject,
	body: z.infer<typeof instanceCancelSchema>,
) {
	await cancelApprovalInstance({
		instanceId: body.id,
		// 应用令牌不是用户：actor_id 留空，操作人靠 actorName 识别
		actorId: null,
		actorName: `应用令牌 ${subject.appName}`,
		reason: body.reason,
	});
	return { id: body.id, canceled: true };
}

/** 应用令牌：全量任务 */
export async function queryAppApprovalTasks(
	_subject: ApiSubject,
	body: z.infer<typeof appTaskQuerySchema>,
) {
	return listApprovalTasksForAdmin(body);
}

/** 应用令牌：代办任意任务（记录归属真实审批人） */
export async function actApprovalTaskForApp(
	_subject: ApiSubject,
	body: z.infer<typeof taskActionSchema>,
) {
	const [task] = await db
		.select()
		.from(approvalTask)
		.where(eq(approvalTask.id, body.taskId))
		.limit(1);
	if (!task) throw new OpenApiError("NOT_FOUND", "审批任务不存在");

	const briefs = task.assigneeId
		? await getClientUserBriefs([task.assigneeId])
		: {};
	const result = await decideApprovalTask({
		taskId: body.taskId,
		action: body.action as TaskDecisionAction,
		actorId: task.assigneeId,
		actorName: task.assigneeId
			? briefs[task.assigneeId]?.username
			: task.assigneeExternal?.name,
		externalId: task.assigneeExternal?.externalId,
		comment: body.comment,
		attachmentIds: body.attachmentIds,
		fields: body.fields as Record<string, JsonValue> | undefined,
		targetNodeId: body.targetNodeId,
	});
	return { taskId: body.taskId, result };
}
