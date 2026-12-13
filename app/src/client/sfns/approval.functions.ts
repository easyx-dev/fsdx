/**
 * 审批（员工侧）Server Functions
 *
 * 查看与处理按「任务授权」：不属于该单据的发起人 / 审批人 / 抄送人一律拒绝；
 * 管理能力（模板、全量实例）在 approval-manage.functions.ts 用权限码收口。
 */

import { sniffImage } from "@easyx/image-toolkit";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientAuthGuard } from "#/middleware/client-auth";
import {
	CLIENT_PERMISSIONS,
	hasClientPermission,
} from "#/permissions/client-permissions";
import { approvalAttachmentLink } from "#/services/approval/approval.constants";
import {
	approvalAssignSchema,
	approvalBatchDecideSchema,
	approvalDecideSchema,
	approvalInstanceIdSchema,
	approvalResubmitSchema,
	approvalSubjectSchema,
	approvalWithdrawSchema,
	formApprovalBindingSchema,
	myApprovalsSchema,
	returnedFormSaveSchema,
} from "#/services/approval/approval.schemas";
import {
	type ApprovalCommentAction,
	listApprovalCommentTemplates,
} from "#/services/approval/approval-comment.server";
import { getEffectiveApprovalBinding } from "#/services/approval/approval-flow.server";
import {
	assertCanViewApproval,
	getApprovalInstanceDetail,
	getApprovalSummariesForSubject,
	listMyApprovalInstances,
	resubmitApprovalInstance,
	withdrawApprovalInstance,
} from "#/services/approval/approval-instance.server";
import {
	addSignApprovalTask,
	decideApprovalTask,
	decideApprovalTasksBatch,
	revokeTransferApprovalTask,
	transferApprovalTask,
} from "#/services/approval/approval-task.server";
import { uploadFile } from "#/services/file/file.server";
import { getPublishedFormDefinition } from "#/services/form-engine/form-definition.server";
import {
	getPortalReturnedForm,
	savePortalReturnedForm,
	submitPortalReturnedForm,
} from "#/services/form-engine/form-portal.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";

const MODULE = "approval";

function logPortal(
	ctx: { userId: string; username: string },
	action: string,
	target?: { id?: string; name?: string },
): void {
	logCrud({ id: ctx.userId, username: ctx.username }, MODULE, action, target, {
		operatorType: "client",
	});
}

/** 我参与的审批：待我审批 / 我发起的 / 抄送我的 / 我已办 */
export const listMyApprovalsSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(myApprovalsSchema)
	.handler(async ({ data, context }) =>
		listMyApprovalInstances({ userId: context.userId, tab: data.tab }),
	);

/** 填写页提示：该表单当前生效的审批绑定与已发布流程（无绑定 / 未发布也可提示） */
export const getApprovalBindingSummarySFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(formApprovalBindingSchema)
	.handler(async ({ data }) => {
		// 只允许查询已发布表单，避免把流程配置变成任意 id 探测接口
		const form = await getPublishedFormDefinition(data.subjectId);
		if (!form) return null;
		return getEffectiveApprovalBinding({
			subjectType: "form_instance",
			subjectId: data.subjectId,
		});
	});

/** 审批详情（含变更对比、时间线、流程图进度） */
export const getApprovalDetailSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(approvalInstanceIdSchema)
	.handler(async ({ data, context }) => {
		await assertCanViewApproval({
			instanceId: data.instanceId,
			userId: context.userId,
			canAdmin: hasClientPermission(
				context.rolePermissions,
				CLIENT_PERMISSIONS.APPROVAL_ADMIN,
			),
		});
		return getApprovalInstanceDetail(data.instanceId, {
			userId: context.userId,
		});
	});

/** 同意 / 驳回 / 退回 */
export const decideApprovalTaskSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(approvalDecideSchema)
	.handler(async ({ data, context }) => {
		const result = await decideApprovalTask({
			taskId: data.taskId,
			action: data.action,
			actorId: context.userId,
			actorName: context.username,
			comment: data.comment,
			attachmentIds: data.attachmentIds,
			targetNodeId: data.targetNodeId,
			// SFn 校验按 unknown 收口，服务层只接受可序列化的字段值
			fields: data.fields as
				| Record<string, import("@fsdx/form-engine/schema").JsonValue>
				| undefined,
		});
		logPortal(context, data.action, { id: data.taskId });
		return result;
	});

/** 批量处理（门户审批中心多选用）：逐条返回结果，部分失败可解释 */
export const decideApprovalTasksBatchSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(approvalBatchDecideSchema)
	.handler(async ({ data, context }) => {
		const results = await decideApprovalTasksBatch({
			taskIds: data.taskIds,
			action: data.action,
			actorId: context.userId,
			actorName: context.username,
			comment: data.comment,
			targetNodeId: data.targetNodeId,
		});
		// 批量是跨单据的动作，target 保持为空，成功/失败统计只作审计描述
		logPortal(context, `batch_${data.action}`);
		return results;
	});

/**
 * 上传审批附件（门户侧）
 *
 * 门户用户不是管理端角色，不能复用管理端的上传入口；这里用客户端登录守卫直接调文件服务，
 * 落成永久文件后返回 file id，处理审批时随 attachmentIds 一起提交。
 */
export const uploadApprovalAttachmentSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator((data: unknown) => {
		if (!(data instanceof FormData)) throw new Error("Expected FormData");
		const field = data.get("file");
		if (!field || !(field instanceof File)) throw new Error("未选择文件");
		return { file: field };
	})
	.handler(async ({ data: { file: fileField }, context }) => {
		if (fileField.size > 20 * 1024 * 1024) {
			throw new Error("附件不能超过 20MB");
		}
		const buffer = Buffer.from(await fileField.arrayBuffer());
		const sniffed = sniffImage(buffer);
		// 只信魔数：嗅探不出图片特征时一律按二进制流存，绝不采信客户端声明的 mimeType，
		// 否则上传方可以自述 text/html 让附件在浏览器里被当页面执行
		const mimeType = sniffed?.mimeType ?? "application/octet-stream";
		const imageMeta =
			sniffed && sniffed.width !== null && sniffed.height !== null
				? { width: sniffed.width, height: sniffed.height }
				: null;
		const { record } = await uploadFile(
			buffer,
			fileField.name,
			mimeType,
			true,
			imageMeta,
		);
		logCrud(
			{ id: context.userId, username: context.username },
			"approval",
			"upload_attachment",
			{ id: record.id, name: record.originalName },
			{ operatorType: "client" },
		);
		return {
			id: record.id,
			name: record.originalName,
			url: approvalAttachmentLink(record.id),
		};
	});

/** 主体的全部审批摘要（同一主体并发多条流程时逐条返回） */
export const getApprovalSummariesForSubjectSFn = createServerFn({
	method: "GET",
})
	.middleware([clientAuthGuard])
	.validator(approvalSubjectSchema)
	.handler(async ({ data, context }) =>
		getApprovalSummariesForSubject({
			subjectType: data.subjectType,
			subjectId: data.subjectId,
			userId: context.userId,
		}),
	);

/** 审批意见模板（审批处理条快捷填入） */
export const listApprovalCommentTemplatesSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({ action: z.enum(["approve", "reject", "return"]).optional() }),
	)
	.handler(async ({ data }) =>
		listApprovalCommentTemplates(
			data.action as ApprovalCommentAction | undefined,
		),
	);

/** 撤回转交：把转交出去还没处理的任务收回 */
export const revokeTransferApprovalTaskSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(z.object({ taskId: z.uuid() }))
	.handler(async ({ data, context }) => {
		await revokeTransferApprovalTask({
			taskId: data.taskId,
			actorId: context.userId,
			actorName: context.username,
		});
		logPortal(context, "revoke_transfer", { id: data.taskId });
		return { ok: true };
	});

/** 转交 */
export const transferApprovalTaskSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(approvalAssignSchema)
	.handler(async ({ data, context }) => {
		await transferApprovalTask({
			taskId: data.taskId,
			actorId: context.userId,
			actorName: context.username,
			targetUserId: data.targetUserId,
			comment: data.comment,
		});
		logPortal(context, "transfer", { id: data.taskId });
		return { ok: true };
	});

/** 加签（会签节点） */
export const addSignApprovalTaskSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(approvalAssignSchema)
	.handler(async ({ data, context }) => {
		await addSignApprovalTask({
			taskId: data.taskId,
			actorId: context.userId,
			actorName: context.username,
			targetUserId: data.targetUserId,
			comment: data.comment,
		});
		logPortal(context, "add_sign", { id: data.taskId });
		return { ok: true };
	});

/** 撤回（仅首节点未处理前） */
export const withdrawApprovalSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(approvalWithdrawSchema)
	.handler(async ({ data, context }) => {
		await withdrawApprovalInstance({
			instanceId: data.instanceId,
			actorId: context.userId,
			actorName: context.username,
			comment: data.comment,
		});
		logPortal(context, "withdraw", { id: data.instanceId });
		return { ok: true };
	});

/** 退回后重提（复用同一审批实例） */
export const resubmitApprovalSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(approvalResubmitSchema)
	.handler(async ({ data, context }) => {
		await resubmitApprovalInstance({
			instanceId: data.instanceId,
			actorId: context.userId,
			actorName: context.username,
			comment: data.comment,
		});
		logPortal(context, "resubmit", { id: data.instanceId });
		return { ok: true };
	});

/** 退回单编辑页初始化 */
export const getPortalReturnedFormSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(approvalInstanceIdSchema)
	.handler(async ({ data, context }) =>
		getPortalReturnedForm({
			instanceId: data.instanceId,
			userId: context.userId,
		}),
	);

/** 保存退回单修改 */
export const savePortalReturnedFormSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(returnedFormSaveSchema)
	.handler(async ({ data, context }) => {
		const record = await savePortalReturnedForm({
			instanceId: data.instanceId,
			definitionId: data.definitionId,
			data: data.data,
			userId: context.userId,
		});
		logPortal(context, "save_returned", {
			id: record.id,
			name: record.definitionId,
		});
		return record;
	});

/** 退回单重新提交 */
export const submitPortalReturnedFormSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(returnedFormSaveSchema)
	.handler(async ({ data, context }) => {
		const record = await submitPortalReturnedForm({
			instanceId: data.instanceId,
			definitionId: data.definitionId,
			data: data.data,
			userId: context.userId,
		});
		logPortal(context, "submit_returned", { id: record.id });
		return record;
	});
