/**
 * 审批模块的宿主侧 zod schema：SFn 入参的单一来源
 */

import { approvalFlowConfigSchema } from "@fsdx/approval/schema";
import { z } from "zod";

const idSchema = z.object({ id: z.uuid("id 不合法") });

/** 新建流程模板 */
export const approvalFlowCreateSchema = z.object({
	code: z
		.string()
		.min(2)
		.max(64)
		.regex(/^[a-z0-9][a-z0-9_-]*$/, "编码只能用小写字母、数字、下划线与短横线"),
	name: z.string().min(1).max(100),
	description: z.string().max(500).optional(),
	subjectType: z.string().min(1).max(64).optional(),
	config: approvalFlowConfigSchema,
});

/** 保存草稿 */
export const approvalFlowSaveSchema = z.object({
	id: z.uuid("流程 id 不合法"),
	config: approvalFlowConfigSchema,
});

/** 流程 id */
export const approvalFlowIdSchema = idSchema;

/** 版本切换 */
export const approvalVersionSwitchSchema = z.object({
	id: z.uuid("流程 id 不合法"),
	version: z.number().int().min(1),
});

/**
 * 主体绑定
 *
 * `kind=none` 表示明确关闭该主体的审批（不再回落该类型的默认流程），此时不需要流程；
 * 其余情况必须选流程。
 */
export const approvalBindingSchema = z
	.object({
		subjectType: z.string().min(1).max(64),
		subjectId: z.string().min(1).max(200).nullable().optional(),
		flowId: z.uuid("流程 id 不合法").optional(),
		kind: z.enum(["flow", "none"]).optional(),
		isEnabled: z.boolean().optional(),
	})
	.refine((data) => data.kind === "none" || Boolean(data.flowId), {
		message: "请选择流程模板",
		path: ["flowId"],
	});

/** 绑定 id */
export const approvalBindingIdSchema = idSchema;

/** 审批实例 id */
export const approvalInstanceIdSchema = z.object({
	instanceId: z.uuid("审批单据 id 不合法"),
});

/** 处理任务 */
export const approvalDecideSchema = z.object({
	taskId: z.uuid("任务 id 不合法"),
	action: z.enum(["approve", "reject", "return"]),
	comment: z.string().max(2000).optional(),
	attachmentIds: z.array(z.uuid()).max(20).optional(),
	fields: z.record(z.string(), z.unknown()).optional(),
	/** 退回时回退到该节点；缺省为退回发起人 */
	targetNodeId: z.string().min(1).max(64).optional(),
});

/** 转交 / 加签 */
export const approvalAssignSchema = z.object({
	taskId: z.uuid("任务 id 不合法"),
	targetUserId: z.uuid("目标用户 id 不合法"),
	comment: z.string().max(500).optional(),
});

/** 批量处理（门户审批中心多选）：一批任务共用同一动作与意见 */
export const approvalBatchDecideSchema = z.object({
	taskIds: z
		.array(z.uuid())
		.min(1, "至少选择一条")
		.max(100, "单次最多处理 100 条"),
	action: z.enum(["approve", "reject", "return"]),
	comment: z.string().max(2000).optional(),
	targetNodeId: z.string().min(1).max(64).optional(),
});

/** 挂起 / 恢复 */
export const approvalSuspendSchema = z.object({
	instanceId: z.uuid("审批单据 id 不合法"),
	reason: z.string().min(1, "请填写挂起原因").max(200),
});

/** 撤回 */
export const approvalWithdrawSchema = z.object({
	instanceId: z.uuid("审批单据 id 不合法"),
	comment: z.string().max(500).optional(),
});

/** 终止 */
export const approvalCancelSchema = z.object({
	instanceId: z.uuid("审批单据 id 不合法"),
	reason: z.string().min(1, "终止必须填写原因").max(500),
});

/** 重提 */
export const approvalResubmitSchema = z.object({
	instanceId: z.uuid("审批单据 id 不合法"),
	comment: z.string().max(500).optional(),
});

/** 退回单保存/重提：实例 + 定义 + 数据 */
export const returnedFormSaveSchema = z.object({
	instanceId: z.uuid("实例 id 不合法"),
	definitionId: z.uuid("表单 id 不合法"),
	data: z.record(z.string(), z.json()),
});

/** 我参与的审批列表 */
export const myApprovalsSchema = z.object({
	tab: z.enum(["pending", "created", "cc", "done"]),
});

/** 按主体取审批摘要（表单记录详情页） */
export const approvalSubjectSchema = z.object({
	subjectType: z.string().min(1).max(64),
	subjectId: z.uuid("主体 id 不合法"),
});

/** 表单填写页的审批绑定摘要：只允许查表单定义，避免用任意主体探测流程 */
export const formApprovalBindingSchema = z.object({
	subjectId: z.uuid("表单 id 不合法"),
});

/** 管理端实例列表 */
export const approvalInstanceListSchema = z.object({
	flowId: z.uuid().optional(),
	subjectType: z.string().max(64).optional(),
	status: z.enum(["running", "suspended", "finished"]).optional(),
	result: z
		.enum(["approved", "rejected", "returned", "withdrawn", "canceled"])
		.optional(),
	keyword: z.string().max(100).optional(),
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(100).optional(),
});

/** 用户 / 角色检索 */
export const approvalDirectorySearchSchema = z.object({
	keyword: z.string().max(100).optional(),
});

/** 主体字段契约 */
export const approvalSubjectFieldsSchema = z.object({
	subjectType: z.string().min(1).max(64),
	subjectId: z.string().min(1).max(200),
});

/** 解析预览：用当前用户 mock 提交人 */
export const approvalPreviewSchema = z.object({
	config: approvalFlowConfigSchema,
	nodeId: z.string().min(1).max(64),
	submitterId: z.uuid().optional(),
	values: z.record(z.string(), z.unknown()).optional(),
});
