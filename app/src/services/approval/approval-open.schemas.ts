/**
 * 开放 API（审批域）请求体 schema：单一来源
 *
 * 用户令牌与应用令牌各自一套：用户令牌不允许指定提交人 / 外部审批人，
 * 应用令牌必须显式指定提交人。id 与筛选条件一律走 body（路径不带参数）。
 */

import { z } from "zod";

/** 外部主体的字段描述（无适配器时由调用方自带快照） */
const fieldDescriptorSchema = z.object({
	key: z.string().min(1).max(100),
	label: z.string().min(1).max(200),
	type: z.string().max(40).optional(),
});

/** 提交快照字段（外部主体必填，其余主体可省略） */
const subjectSnapshotFields = {
	title: z.string().min(1).max(200).optional(),
	url: z.string().max(500).optional(),
	values: z.record(z.string(), z.json()).optional(),
	fields: z.array(fieldDescriptorSchema).max(300).optional(),
};

/** 创建审批的基础字段（两类令牌共用） */
const instanceCreateBaseSchema = z.object({
	subjectType: z.string().min(1).max(64),
	subjectId: z.string().min(1).max(200),
	/** 显式指定流程；缺省按主体绑定解析 */
	flowId: z.uuid().optional(),
	bindingKey: z.string().min(1).max(200).optional(),
	...subjectSnapshotFields,
	callbackUrl: z.url().max(500).optional(),
});

/**
 * 用户令牌：创建审批（发起人固定为令牌用户）
 *
 * 不允许 external 主体：外部单据的快照由调用方自述，只能由可信的应用令牌创建。
 */
export const userInstanceCreateSchema = instanceCreateBaseSchema.refine(
	(value) => value.subjectType !== "external",
	{
		message: "用户令牌不能创建外部主体单据，请使用应用令牌",
		path: ["subjectType"],
	},
);

/** 应用令牌：创建审批（必须指定提交人） */
export const appInstanceCreateSchema = instanceCreateBaseSchema.extend({
	/** 站内提交人 */
	submitterId: z.uuid().optional(),
	/** 外部提交人标识（与 submitterId 二选一） */
	submitterExternalId: z.string().min(1).max(100).optional(),
	submitterName: z.string().max(100).optional(),
	externalApprovers: z.array(z.string().min(1).max(100)).max(50).optional(),
});

/** 单据 id */
const instanceIdBodySchema = z.object({
	id: z.uuid("审批单据 id 不合法"),
});

/** 单据详情 */
export const instanceDetailSchema = instanceIdBodySchema;

/** 撤回 */
export const instanceWithdrawSchema = instanceIdBodySchema.extend({
	comment: z.string().max(2000).optional(),
});

/** 强制终止（应用令牌） */
export const instanceCancelSchema = instanceIdBodySchema.extend({
	reason: z.string().min(1).max(2000),
});

/** 挂起（应用令牌）：暂停处理、超时与催办 */
export const instanceSuspendSchema = instanceIdBodySchema.extend({
	reason: z.string().min(1, "请填写挂起原因").max(200),
});

/** 处理任务 */
export const taskActionSchema = z.object({
	taskId: z.uuid("任务 id 不合法"),
	action: z.enum(["approve", "reject", "return"]),
	comment: z.string().max(2000).optional(),
	attachmentIds: z.array(z.uuid()).max(20).optional(),
	fields: z.record(z.string(), z.json()).optional(),
	/** 仅 action=return 时有意义：回退到该节点（否则退回发起人） */
	targetNodeId: z.string().min(1).max(64).optional(),
});

/** 批量处理：同一动作与意见作用于一批任务，逐条返回结果 */
export const taskBatchActionSchema = z.object({
	taskIds: z.array(z.uuid()).min(1).max(100),
	action: z.enum(["approve", "reject", "return"]),
	comment: z.string().max(2000).optional(),
	/** 仅 action=return 时有意义：回退到该节点 */
	targetNodeId: z.string().min(1).max(64).optional(),
});

/** 用户令牌：我的单据汇总（无筛选条件，POST 以保持方法统一） */
export const userInstanceQuerySchema = z.object({});

/** 用户令牌：我的待办（无筛选条件，POST 以保持方法统一） */
export const userTaskQuerySchema = z.object({});

/** 应用令牌：实例列表 */
export const appInstanceQuerySchema = z.object({
	flowId: z.uuid().optional(),
	subjectType: z.string().max(64).optional(),
	subjectId: z.string().max(200).optional(),
	status: z.enum(["running", "finished"]).optional(),
	result: z
		.enum(["approved", "rejected", "returned", "withdrawn", "canceled"])
		.optional(),
	submitterId: z.uuid().optional(),
	keyword: z.string().max(100).optional(),
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(100).optional(),
});

/** 应用令牌：任务列表 */
export const appTaskQuerySchema = z.object({
	status: z.enum(["pending", "done", "skipped", "canceled"]).optional(),
	assigneeId: z.uuid().optional(),
	instanceId: z.uuid().optional(),
	externalId: z.string().max(100).optional(),
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(100).optional(),
});
