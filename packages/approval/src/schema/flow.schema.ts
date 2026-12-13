/**
 * 审批流程 DSL 的 zod 定义：保存校验的单一事实来源
 *
 * 三重用途共用一份定义：服务端保存/发布校验、AI 输出契约（`z.toJSONSchema`）、
 * 设计器属性面板的约束依据。图语义层面的检查（环、可达性、字段引用）在 lint.ts。
 */

import { parseExpression } from "@fsdx/lib/expression";
import { z } from "zod";
import {
	APPROVAL_MODES,
	APPROVER_RULE_TYPES,
	CALENDAR_MODES,
	EMPTY_APPROVER_POLICIES,
	ESCALATION_ACTIONS,
	FLOW_LIMITS,
	FLOW_NODE_KINDS,
	GATEWAY_DIRECTIONS,
	GATEWAY_MODES,
	REJECT_STRATEGIES,
	SELF_POLICIES,
	TIMEOUT_ACTIONS,
	WITHDRAW_POLICIES,
} from "./flow.constants";
import type { ApprovalFlowConfig } from "./flow.types";

/** 条件表达式：语法错误在结构层即暴露 */
export const flowExprSchema = z.string().superRefine((value, ctx) => {
	if (!value.trim()) {
		ctx.addIssue({ code: "custom", message: "表达式不能为空" });
		return;
	}
	const parsed = parseExpression(value);
	if (!parsed.ok) {
		ctx.addIssue({ code: "custom", message: parsed.error });
	}
});

/** 节点 / 连线 id：稳定标识，画布与记录都以它为准 */
const flowIdSchema = z
	.string()
	.min(1, "id 不能为空")
	.max(64, "id 过长")
	.regex(/^[A-Za-z0-9_-]+$/, "id 只能由字母、数字、下划线与短横线组成");

const nodeIdSchema = flowIdSchema;

export const flowPointSchema = z.object({
	x: z.number().finite(),
	y: z.number().finite(),
});

/** 规则级条件：命中才参与解析 */
const ruleCondition = { condition: flowExprSchema.optional() };

const userRuleSchema = z.object({
	type: z.literal("user"),
	userIds: z
		.array(z.uuid())
		.min(1, "至少选择一位用户")
		.max(FLOW_LIMITS.maxApprovers),
	...ruleCondition,
});

const roleRuleSchema = z.object({
	type: z.literal("role"),
	roleIds: z
		.array(z.uuid())
		.min(1, "至少选择一个角色")
		.max(FLOW_LIMITS.maxApprovers),
	...ruleCondition,
});

const deptLeaderRuleSchema = z
	.object({
		type: z.literal("dept_leader"),
		dept: z.enum(["submitter", "field"]),
		fieldKey: z.string().min(1).optional(),
		...ruleCondition,
	})
	.superRefine((value, ctx) => {
		if (value.dept === "field" && !value.fieldKey) {
			ctx.addIssue({
				code: "custom",
				message: "取字段部门时需指定部门字段",
				path: ["fieldKey"],
			});
		}
	});

const submitterLeaderRuleSchema = z.object({
	type: z.literal("submitter_leader"),
	...ruleCondition,
});

const fieldRuleSchema = z.object({
	type: z.literal("field"),
	fieldKey: z.string().min(1, "需指定负责人字段"),
	...ruleCondition,
});

const submitterRuleSchema = z.object({
	type: z.literal("submitter"),
	...ruleCondition,
});
const externalRuleSchema = z.object({
	type: z.literal("external"),
	...ruleCondition,
});

export const approverRuleSchema = z.discriminatedUnion("type", [
	userRuleSchema,
	roleRuleSchema,
	deptLeaderRuleSchema,
	submitterLeaderRuleSchema,
	fieldRuleSchema,
	submitterRuleSchema,
	externalRuleSchema,
]);

export const approverRuleListSchema = z
	.array(approverRuleSchema)
	.min(1, "至少配置一条审批人规则")
	.max(8, "审批人规则过多");

/** 超时升级的一级 */
const escalationLevelSchema = z.object({
	afterHours: z
		.number()
		.int()
		.min(1, "升级时长至少 1 小时")
		.max(FLOW_LIMITS.maxDueHours),
	action: z.enum(ESCALATION_ACTIONS),
	target: z.array(approverRuleSchema).max(8).optional(),
	comment: z.string().max(200).optional(),
});

const escalationListSchema = z
	.array(escalationLevelSchema)
	.min(1)
	.max(FLOW_LIMITS.maxEscalationLevels, "升级层级过多");

export const flowNodeSchema = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("start"),
		id: nodeIdSchema,
		name: z.string().max(50).optional(),
		position: flowPointSchema,
	}),
	z.object({
		kind: z.literal("approve"),
		id: nodeIdSchema,
		name: z.string().min(1, "节点名称不能为空").max(50),
		position: flowPointSchema,
		approver: approverRuleListSchema,
		mode: z.enum(APPROVAL_MODES),
		rejectStrategy: z.enum(REJECT_STRATEGIES).optional(),
		writableFields: z
			.array(z.string().min(1))
			.max(FLOW_LIMITS.maxWritableFields)
			.optional(),
		commentRequired: z.boolean().optional(),
		dueHours: z
			.number()
			.int()
			.min(1, "时限至少 1 小时")
			.max(FLOW_LIMITS.maxDueHours)
			.optional(),
		calendar: z.enum(CALENDAR_MODES).optional(),
		timeoutAction: z.enum(TIMEOUT_ACTIONS).optional(),
		escalation: escalationListSchema.optional(),
		selfPolicy: z.enum(SELF_POLICIES).optional(),
		returnTargets: z
			.array(nodeIdSchema)
			.max(FLOW_LIMITS.maxReturnTargets)
			.optional(),
	}),
	z.object({
		kind: z.literal("cc"),
		id: nodeIdSchema,
		name: z.string().min(1, "节点名称不能为空").max(50),
		position: flowPointSchema,
		recipients: approverRuleListSchema,
	}),
	z.object({
		kind: z.literal("auto"),
		id: nodeIdSchema,
		name: z.string().min(1, "节点名称不能为空").max(50),
		position: flowPointSchema,
		condition: flowExprSchema.optional(),
	}),
	z.object({
		kind: z.literal("gateway"),
		id: nodeIdSchema,
		name: z.string().min(1, "节点名称不能为空").max(50),
		position: flowPointSchema,
		mode: z.enum(GATEWAY_MODES),
		direction: z.enum(GATEWAY_DIRECTIONS),
		pairId: flowIdSchema,
	}),
	z
		.object({
			kind: z.literal("delay"),
			id: nodeIdSchema,
			name: z.string().min(1, "节点名称不能为空").max(50),
			position: flowPointSchema,
			hours: z
				.number()
				.int()
				.min(1, "等待时长至少 1 小时")
				.max(FLOW_LIMITS.maxDueHours)
				.optional(),
			until: flowExprSchema.optional(),
			calendar: z.enum(CALENDAR_MODES).optional(),
		})
		.superRefine((value, ctx) => {
			// hours 与 until 是两种口径，同时配置会让 until 被静默忽略，因此在结构层直接拒绝
			if (!value.hours && !value.until) {
				ctx.addIssue({
					code: "custom",
					message: "需指定等待时长或截止表达式",
					path: ["hours"],
				});
			}
			if (value.hours && value.until) {
				ctx.addIssue({
					code: "custom",
					message: "等待时长与截止表达式只能配置一个",
					path: ["hours"],
				});
			}
		}),
	z.object({
		kind: z.literal("end"),
		id: nodeIdSchema,
		name: z.string().max(50).optional(),
		position: flowPointSchema,
	}),
]);

export const flowEdgeSchema = z.object({
	id: flowIdSchema,
	source: nodeIdSchema,
	target: nodeIdSchema,
	condition: flowExprSchema.optional(),
	label: z.string().max(50).optional(),
	priority: z.number().int().min(0).max(1000).optional(),
	isDefault: z.boolean().optional(),
});

export const approvalFlowConfigSchema = z
	.object({
		version: z.literal(1),
		title: z.string().max(100).optional(),
		subjectType: z.string().min(1).max(64).optional(),
		emptyApproverPolicy: z.enum(EMPTY_APPROVER_POLICIES).default("error"),
		withdrawPolicy: z.enum(WITHDRAW_POLICIES).optional(),
		nodes: z
			.array(flowNodeSchema)
			.min(2, "至少包含开始与结束节点")
			.max(FLOW_LIMITS.maxNodes),
		edges: z.array(flowEdgeSchema).max(FLOW_LIMITS.maxEdges),
	})
	.superRefine((config, ctx) => {
		const nodeIds = new Set<string>();
		for (const [index, node] of config.nodes.entries()) {
			if (nodeIds.has(node.id)) {
				ctx.addIssue({
					code: "custom",
					message: `节点 id「${node.id}」重复`,
					path: ["nodes", index, "id"],
				});
			}
			nodeIds.add(node.id);
		}
		const edgeIds = new Set<string>();
		for (const [index, edge] of config.edges.entries()) {
			if (edgeIds.has(edge.id)) {
				ctx.addIssue({
					code: "custom",
					message: `连线 id「${edge.id}」重复`,
					path: ["edges", index, "id"],
				});
			}
			edgeIds.add(edge.id);
			if (!nodeIds.has(edge.source)) {
				ctx.addIssue({
					code: "custom",
					message: `连线起点「${edge.source}」不存在`,
					path: ["edges", index, "source"],
				});
			}
			if (!nodeIds.has(edge.target)) {
				ctx.addIssue({
					code: "custom",
					message: `连线终点「${edge.target}」不存在`,
					path: ["edges", index, "target"],
				});
			}
			if (edge.source === edge.target) {
				ctx.addIssue({
					code: "custom",
					message: "连线不能指向自身",
					path: ["edges", index, "target"],
				});
			}
		}
		const starts = config.nodes.filter((node) => node.kind === "start");
		if (starts.length !== 1) {
			ctx.addIssue({
				code: "custom",
				message: "流程必须有且只有一个开始节点",
				path: ["nodes"],
			});
		}
	});

/** 解析并校验流程定义；失败返回可读问题清单 */
export function parseApprovalFlow(
	input: unknown,
):
	| { ok: true; config: ApprovalFlowConfig }
	| { ok: false; issues: Array<{ path: string; message: string }> } {
	const result = approvalFlowConfigSchema.safeParse(input);
	if (result.success) {
		return { ok: true, config: result.data as ApprovalFlowConfig };
	}
	return {
		ok: false,
		issues: result.error.issues.map((issue) => ({
			path: issue.path.join("."),
			message: issue.message,
		})),
	};
}

/** 空流程：新建模板时的初始画布 */
export function createEmptyFlow(): ApprovalFlowConfig {
	return {
		version: 1,
		emptyApproverPolicy: "error",
		nodes: [
			{ kind: "start", id: "start", name: "开始", position: { x: 80, y: 160 } },
			{
				kind: "approve",
				id: "approve_1",
				name: "审批",
				position: { x: 360, y: 160 },
				approver: [{ type: "submitter_leader" }],
				mode: "single",
			},
			{ kind: "end", id: "end", name: "结束", position: { x: 640, y: 160 } },
		],
		edges: [
			{ id: "edge_start_approve_1", source: "start", target: "approve_1" },
			{ id: "edge_approve_1_end", source: "approve_1", target: "end" },
		],
	};
}

export { APPROVER_RULE_TYPES, FLOW_NODE_KINDS };
