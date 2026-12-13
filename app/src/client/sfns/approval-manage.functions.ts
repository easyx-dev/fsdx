/**
 * 审批（管理侧）Server Functions：流程模板、绑定、全量实例
 *
 * 全部经客户端权限码收口（approval:manage / admin）；服务端仍是唯一权威。
 * 开放 API 应用管理见 sfns/api-client.functions.ts。
 */

import { flowNodeById } from "@fsdx/approval/schema";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientPermGuard } from "#/middleware/client-auth";
import { CLIENT_PERMISSIONS } from "#/permissions/client-permissions";
import {
	approvalBindingIdSchema,
	approvalBindingSchema,
	approvalCancelSchema,
	approvalDirectorySearchSchema,
	approvalFlowCreateSchema,
	approvalFlowIdSchema,
	approvalFlowSaveSchema,
	approvalInstanceListSchema,
	approvalPreviewSchema,
	approvalSubjectFieldsSchema,
	approvalSuspendSchema,
	approvalVersionSwitchSchema,
} from "#/services/approval/approval.schemas";
import { previewApprovers } from "#/services/approval/approval-approver.server";
import {
	getApprovalWorkCalendarSettings,
	saveApprovalWorkCalendar,
} from "#/services/approval/approval-calendar.server";
import {
	deleteApprovalChain,
	listApprovalChains,
	upsertApprovalChain,
} from "#/services/approval/approval-chain.server";
import {
	createApprovalCommentTemplate,
	deleteApprovalCommentTemplate,
	listApprovalCommentTemplatesForAdmin,
	setApprovalCommentTemplateStatus,
	updateApprovalCommentTemplate,
} from "#/services/approval/approval-comment.server";
import {
	getApprovalDeptTree,
	getApprovalSubjectFields,
	listApprovalRoles,
	searchApprovalUsers,
} from "#/services/approval/approval-directory.server";
import {
	createApprovalFlow,
	deleteApprovalBinding,
	deleteApprovalFlow,
	getApprovalFlow,
	listApprovalBindings,
	listApprovalFlows,
	listApprovalFlowVersions,
	publishApprovalFlow,
	saveApprovalFlowDraft,
	switchApprovalFlowVersion,
	unpublishApprovalFlow,
	upsertApprovalBinding,
} from "#/services/approval/approval-flow.server";
import {
	cancelApprovalInstance,
	listApprovalInstancesForAdmin,
	resumeApprovalInstance,
	suspendApprovalInstance,
} from "#/services/approval/approval-instance.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";

const MODULE = "approval";

/** 审批管理侧的动作类型：对应审计的 targetType，避免所有动作都记成「流程模板」 */
type ManageTargetType =
	| "approval_flow"
	| "approval_binding"
	| "approval_instance"
	| "approval_chain"
	| "approval_comment_template"
	| "approval_work_calendar";

function logManage(
	ctx: { userId: string; username: string },
	action: string,
	target: { id?: string; name?: string } | undefined,
	targetType: ManageTargetType,
): void {
	logCrud({ id: ctx.userId, username: ctx.username }, MODULE, action, target, {
		operatorType: "client",
		targetType,
	});
}

/** 模板列表 */
export const listApprovalFlowsSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(z.object({ keyword: z.string().max(100).optional() }).optional())
	.handler(async ({ data }) => listApprovalFlows(data?.keyword));

/** 单条模板 */
export const getApprovalFlowSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowIdSchema)
	.handler(async ({ data }) => {
		const flow = await getApprovalFlow(data.id);
		if (!flow) throw new Error("流程模板不存在或已删除");
		return flow;
	});

/** 新建模板 */
export const createApprovalFlowSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowCreateSchema)
	.handler(async ({ data, context }) => {
		const result = await createApprovalFlow({
			...data,
			actorId: context.userId,
		});
		logManage(
			context,
			"create_flow",
			{ id: result.id, name: data.name },
			"approval_flow",
		);
		return result;
	});

/** 保存草稿 */
export const saveApprovalFlowDraftSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowSaveSchema)
	.handler(async ({ data, context }) => {
		await saveApprovalFlowDraft({
			id: data.id,
			config: data.config,
			actorId: context.userId,
		});
		logManage(context, "save_draft", { id: data.id }, "approval_flow");
		return { ok: true };
	});

/** 发布 */
export const publishApprovalFlowSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowIdSchema)
	.handler(async ({ data, context }) => {
		const result = await publishApprovalFlow({
			id: data.id,
			actorId: context.userId,
		});
		logManage(context, "publish_flow", { id: data.id }, "approval_flow");
		return result;
	});

/** 下架 */
export const unpublishApprovalFlowSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowIdSchema)
	.handler(async ({ data, context }) => {
		await unpublishApprovalFlow(data.id);
		logManage(context, "unpublish_flow", { id: data.id }, "approval_flow");
		return { ok: true };
	});

/** 删除 */
export const deleteApprovalFlowSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowIdSchema)
	.handler(async ({ data, context }) => {
		await deleteApprovalFlow(data.id);
		logManage(context, "delete_flow", { id: data.id }, "approval_flow");
		return { ok: true };
	});

/** 版本列表（只读发布版本；当前无管理界面，保留能力入口） */
export const listApprovalVersionsSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalFlowIdSchema)
	.handler(async ({ data }) => listApprovalFlowVersions(data.id));

/** 版本切换（载入旧版本为草稿，发布后形成新版本） */
export const switchApprovalVersionSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalVersionSwitchSchema)
	.handler(async ({ data, context }) => {
		await switchApprovalFlowVersion({
			id: data.id,
			version: data.version,
			actorId: context.userId,
		});
		logManage(context, "switch_version", { id: data.id }, "approval_flow");
		return { ok: true };
	});

/** 绑定列表 */
export const listApprovalBindingsSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(
		z.object({ subjectType: z.string().max(64).optional() }).optional(),
	)
	.handler(async ({ data }) => listApprovalBindings(data?.subjectType));

/** 新建 / 更新绑定 */
export const upsertApprovalBindingSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalBindingSchema)
	.handler(async ({ data, context }) => {
		const result = await upsertApprovalBinding(data);
		logManage(
			context,
			"bind_flow",
			{
				id: result.id,
				name: `${data.subjectType}:${data.subjectId ?? "*"}`,
			},
			"approval_binding",
		);
		return result;
	});

/** 解除绑定 */
export const deleteApprovalBindingSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalBindingIdSchema)
	.handler(async ({ data, context }) => {
		await deleteApprovalBinding(data.id);
		logManage(context, "unbind_flow", { id: data.id }, "approval_binding");
		return { ok: true };
	});

/** 全量实例（审批管理员） */
export const listApprovalInstancesSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_ADMIN)])
	.validator(approvalInstanceListSchema)
	.handler(async ({ data }) => listApprovalInstancesForAdmin(data));

/** 强制终止（审批管理员） */
export const cancelApprovalInstanceSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_ADMIN)])
	.validator(approvalCancelSchema)
	.handler(async ({ data, context }) => {
		await cancelApprovalInstance({
			instanceId: data.instanceId,
			actorId: context.userId,
			actorName: context.username,
			reason: data.reason,
		});
		return { ok: true };
	});

/** 挂起（审批管理员） */
export const suspendApprovalInstanceSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_ADMIN)])
	.validator(approvalSuspendSchema)
	.handler(async ({ data, context }) => {
		await suspendApprovalInstance({
			instanceId: data.instanceId,
			actorId: context.userId,
			actorName: context.username,
			reason: data.reason,
		});
		return { ok: true };
	});

/** 恢复（审批管理员） */
export const resumeApprovalInstanceSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_ADMIN)])
	.validator(z.object({ instanceId: z.uuid() }))
	.handler(async ({ data, context }) => {
		await resumeApprovalInstance({
			instanceId: data.instanceId,
			actorId: context.userId,
			actorName: context.username,
		});
		return { ok: true };
	});

const commentTemplateSchema = z.object({
	text: z.string().min(1, "请填写意见正文").max(200),
	actions: z.array(z.enum(["approve", "reject", "return"])).max(3),
});

/** 工作日历设置（回显） */
export const getApprovalCalendarSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.handler(async () => getApprovalWorkCalendarSettings());

/** 保存工作日历 */
export const saveApprovalCalendarSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(
		z.object({
			weekend: z.array(z.number().int().min(0).max(6)),
			holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366),
			startHour: z.number().int().min(0).max(24),
			endHour: z.number().int().min(0).max(24),
		}),
	)
	.handler(async ({ data, context }) => {
		await saveApprovalWorkCalendar(data);
		logManage(
			context,
			"save_work_calendar",
			undefined,
			"approval_work_calendar",
		);
		return { ok: true };
	});

/** 意见模板列表（含停用与排序） */
export const listApprovalCommentTemplatesAdminSFn = createServerFn({
	method: "GET",
})
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.handler(async () => listApprovalCommentTemplatesForAdmin());

/** 新建意见模板 */
export const createApprovalCommentTemplateSFn = createServerFn({
	method: "POST",
})
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(commentTemplateSchema)
	.handler(async ({ data, context }) => {
		await createApprovalCommentTemplate(data);
		logManage(
			context,
			"create_comment_template",
			undefined,
			"approval_comment_template",
		);
		return { ok: true };
	});

/** 修改意见模板 */
export const updateApprovalCommentTemplateSFn = createServerFn({
	method: "POST",
})
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(commentTemplateSchema.extend({ id: z.uuid() }))
	.handler(async ({ data, context }) => {
		const ok = await updateApprovalCommentTemplate({
			id: data.id,
			text: data.text,
			actions: data.actions,
		});
		logManage(
			context,
			"update_comment_template",
			{ id: data.id },
			"approval_comment_template",
		);
		return { ok };
	});

/** 启停意见模板 */
export const setApprovalCommentTemplateStatusSFn = createServerFn({
	method: "POST",
})
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(z.object({ id: z.uuid(), enabled: z.boolean() }))
	.handler(async ({ data, context }) => {
		const ok = await setApprovalCommentTemplateStatus(data.id, data.enabled);
		logManage(
			context,
			data.enabled ? "enable_comment_template" : "disable_comment_template",
			{ id: data.id },
			"approval_comment_template",
		);
		return { ok };
	});

/** 删除意见模板 */
export const deleteApprovalCommentTemplateSFn = createServerFn({
	method: "POST",
})
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(z.object({ id: z.uuid() }))
	.handler(async ({ data, context }) => {
		const ok = await deleteApprovalCommentTemplate(data.id);
		logManage(
			context,
			"delete_comment_template",
			{ id: data.id },
			"approval_comment_template",
		);
		return { ok };
	});

const chainSchema = z.object({
	id: z.uuid().optional(),
	name: z.string().min(1, "请填写规则名称").max(100),
	description: z.string().max(500).optional(),
	sourceSubjectType: z.string().min(1).max(64),
	sourceSubjectId: z.string().max(200).optional(),
	triggerResult: z.enum([
		"approved",
		"rejected",
		"returned",
		"withdrawn",
		"canceled",
		"any",
	]),
	targetSubjectType: z.string().min(1).max(64),
	targetSubjectId: z.string().max(200).optional(),
	targetFlowId: z.uuid().optional(),
	bindingKey: z.string().max(200).optional(),
	isEnabled: z.boolean().optional(),
	action: z.object({
		mappings: z
			.array(z.object({ from: z.string().min(1), to: z.string().min(1) }))
			.max(50),
		fixedValues: z.record(z.string(), z.json()).optional(),
	}),
});

/** 编排规则列表 */
export const listApprovalChainsSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.handler(async () => listApprovalChains());

/** 新建 / 更新编排规则 */
export const upsertApprovalChainSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(chainSchema)
	.handler(async ({ data, context }) => {
		const id = await upsertApprovalChain({
			...data,
			action: {
				mappings: data.action.mappings,
				fixedValues: data.action.fixedValues,
			},
		});
		logManage(context, "upsert_chain", { id }, "approval_chain");
		return { id };
	});

/** 删除编排规则 */
export const deleteApprovalChainSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(z.object({ id: z.uuid() }))
	.handler(async ({ data, context }) => {
		await deleteApprovalChain(data.id);
		logManage(context, "delete_chain", { id: data.id }, "approval_chain");
		return { ok: true };
	});

/** 用户检索（审批人选择器） */
export const searchApprovalUsersSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalDirectorySearchSchema)
	.handler(async ({ data }) => searchApprovalUsers(data.keyword));

/** 角色下拉 */
export const listApprovalRolesSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.handler(async () => listApprovalRoles());

/** 部门树（含负责人） */
export const getApprovalDeptTreeSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.handler(async () => getApprovalDeptTree());

/** 主体字段契约（条件与可写字段候选） */
export const getApprovalSubjectFieldsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalSubjectFieldsSchema)
	.handler(async ({ data }) => getApprovalSubjectFields(data));

/** 解析预览：用当前用户 mock 提交人 */
export const previewApproversSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.APPROVAL_MANAGE)])
	.validator(approvalPreviewSchema)
	.handler(async ({ data, context }) => {
		const node = flowNodeById(data.config, data.nodeId);
		if (!node || (node.kind !== "approve" && node.kind !== "cc")) {
			throw new Error("该节点没有审批人配置");
		}
		const rules = node.kind === "approve" ? node.approver : node.recipients;
		return previewApprovers(rules, {
			subjectType: "*",
			subjectId: "--",
			submitterId: data.submitterId ?? context.userId,
			submitterKind: "client",
			values: data.values ?? {},
		});
	});
