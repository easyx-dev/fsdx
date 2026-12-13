/**
 * 流程推进的纯函数：选路、节点结论、条件求值
 *
 * 不含任何 IO：审批人解析、任务落库与通知都在宿主服务端完成，
 * 这里只回答「下一步去哪」「这个节点算通过还是驳回」。
 */

import {
	DEFAULT_FUNCTION_REGISTRY,
	evaluateCondition,
	type FunctionRegistry,
	type PersonContext,
} from "@fsdx/lib/expression";
import {
	APPROVAL_MODE_LABELS,
	APPROVER_RULE_LABELS,
	type ApprovalMode,
	CALENDAR_MODE_LABELS,
	GATEWAY_DIRECTION_LABELS,
	GATEWAY_MODE_LABELS,
	REJECT_STRATEGY_LABELS,
	type RejectStrategy,
	TIMEOUT_ACTION_LABELS,
} from "./flow.constants";
import type {
	ApprovalFlowConfig,
	ApproverRule,
	FlowEdge,
	FlowNode,
} from "./flow.types";

/** 条件求值上下文 */
export interface FlowRuntimeContext {
	/** 主体字段值域（扁平 key → 值） */
	readonly values: Readonly<Record<string, unknown>>;
	readonly person?: PersonContext;
	readonly functions?: FunctionRegistry;
	/** 求值失败回调（默认静默按 false 处理） */
	readonly onIssue?: (code: string, message: string) => void;
}

/** 求值流程条件；失败按 false 处理并由 onIssue 上报 */
export function evaluateFlowCondition(
	text: string | undefined,
	context: FlowRuntimeContext,
): boolean {
	if (!text?.trim()) return true;
	return evaluateCondition(
		text,
		{
			values: context.values,
			functions: context.functions ?? DEFAULT_FUNCTION_REGISTRY,
			person: context.person,
		},
		context.onIssue,
	);
}

export function flowNodeById(
	config: ApprovalFlowConfig,
	nodeId: string,
): FlowNode | undefined {
	return config.nodes.find((node) => node.id === nodeId);
}

/** 节点的出边：条件边按 priority 降序，兜底边永远最后 */
export function outgoingEdges(
	config: ApprovalFlowConfig,
	nodeId: string,
): FlowEdge[] {
	const edges = config.edges.filter((edge) => edge.source === nodeId);
	const conditional = edges
		.filter((edge) => !edge.isDefault)
		.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
	const defaults = edges.filter((edge) => edge.isDefault);
	return [...conditional, ...defaults];
}

/**
 * 选择下一条边：按优先级取第一条条件命中的；
 * 无条件边视为恒命中；都没有则返回 undefined（流程无法继续，由调用方告警）。
 */
export function selectNextEdge(
	config: ApprovalFlowConfig,
	nodeId: string,
	context: FlowRuntimeContext,
): FlowEdge | undefined {
	for (const edge of outgoingEdges(config, nodeId)) {
		const hit = edge.isDefault
			? true
			: evaluateFlowCondition(edge.condition, context);
		if (hit) return edge;
	}
	return undefined;
}

/**
 * 分流网关的扇出：并行取全部出边，包容取条件命中的出边，排他退化为单边选择
 *
 * 非分流网关与普通节点都按单边处理，返回 0 或 1 条。
 */
export function selectNextEdges(
	config: ApprovalFlowConfig,
	nodeId: string,
	context: FlowRuntimeContext,
): FlowEdge[] {
	const node = flowNodeById(config, nodeId);
	const edges = outgoingEdges(config, nodeId);
	if (node?.kind !== "gateway" || node.direction !== "split") {
		const edge = selectNextEdge(config, nodeId, context);
		return edge ? [edge] : [];
	}
	if (node.mode === "parallel") return edges;
	// 兜底边不参与「条件命中」的判定，只在其它边都不命中时才生效，
	// 与单边选路（selectNextEdge）保持同一套语义
	const conditional = edges.filter((edge) => !edge.isDefault);
	const matched = conditional.filter((edge) =>
		evaluateFlowCondition(edge.condition, context),
	);
	const defaults = edges.filter((edge) => edge.isDefault);
	if (node.mode === "inclusive") {
		return matched.length > 0 ? matched : defaults;
	}
	// 排他：首个命中即唯一分支，都没命中才走兜底
	if (matched.length > 0) return [matched[0]];
	return defaults.length > 0 ? [defaults[0]] : [];
}

/** 分流分支组标识：同一对分流/汇合节点靠它收齐令牌 */
export function splitGroupIdOf(splitNodeId: string, entrySeq: number): string {
	return `${splitNodeId}#${entrySeq}`;
}

/** 汇合判定输入：分支组内每个令牌的状态与是否已抵达汇合节点 */
export interface JoinTokenState {
	readonly state: "waiting" | "consumed" | "cancelled";
	/** 是否停在该汇合节点上 */
	readonly atJoin: boolean;
}

/** 汇合判定结果 */
export interface JoinDecision {
	/** 是否放行 */
	readonly fire: boolean;
	/** 已抵达汇合节点的令牌数 */
	readonly arrived: number;
	/** 走到别处结束（不再返回）的分支数，即被消除的死路径 */
	readonly dead: number;
}

/**
 * 汇合判定：至少一枚令牌抵达，且其余令牌也都抵达或已消亡时放行
 *
 * `waiting` 且不在汇合节点 = 分支仍在处理，必须等待；
 * `consumed`（在别处结束）或 `cancelled` 视为死路径，不阻塞汇合。
 */
export function decideJoin(tokens: readonly JoinTokenState[]): JoinDecision {
	const arrived = tokens.filter(
		(token) => token.atJoin && token.state === "waiting",
	).length;
	const pending = tokens.filter(
		(token) => !token.atJoin && token.state === "waiting",
	).length;
	const dead = tokens.filter(
		(token) => token.state === "cancelled" || token.state === "consumed",
	).length;
	return { fire: pending === 0 && arrived > 0, arrived, dead };
}

/** 节点结论：先到先得（or/single）或按会签策略计算（all） */
export type NodeDecision = "approve" | "reject" | "pending";

/**
 * 计算节点结论
 *
 * - single / or：先落库的处理决定结果（服务端按落库顺序传入 decisions）；
 * - all + any：任一驳回即驳回；通过数达到预期才通过（缺省策略，兼容原行为）；
 * - all + continue：出现驳回也不终止，等全员表态后按「存在驳回即驳回」判定；
 * - all + majority：全员表态后按票数定，平票驳回；中途票数已过半可提前判定。
 */
export function decideNodeOutcome(
	mode: ApprovalMode,
	decisions: readonly ("approve" | "reject")[],
	expected: number,
	rejectStrategy: RejectStrategy = "any",
): NodeDecision {
	if (mode !== "all" || rejectStrategy === "any") {
		if (mode === "all") {
			if (decisions.includes("reject")) return "reject";
			if (expected > 0 && decisions.length >= expected) return "approve";
			return "pending";
		}
		return decisions[0] ?? "pending";
	}

	const approved = decisions.filter((item) => item === "approve").length;
	const rejected = decisions.length - approved;
	const settled = expected > 0 && decisions.length >= expected;

	if (rejectStrategy === "continue") {
		if (!settled) return "pending";
		return rejected > 0 ? "reject" : "approve";
	}

	// majority：过半即可提前判定；全员表态后平票视为驳回（fail-closed）
	if (expected > 0) {
		if (rejected * 2 > expected) return "reject";
		if (approved * 2 > expected) return "approve";
	}
	if (!settled) return "pending";
	return approved > rejected ? "approve" : "reject";
}

/** 自动通过节点的进入判定：无条件视为进入 */
export function shouldEnterAutoNode(
	node: FlowNode,
	context: FlowRuntimeContext,
): boolean {
	if (node.kind !== "auto") return true;
	return evaluateFlowCondition(node.condition, context);
}

/** 审批人规则的一句话摘要（画布节点卡、列表与 AI 上下文共用） */
export function describeApproverRule(rule: ApproverRule): string {
	const base = describeApproverRuleBody(rule);
	return rule.condition ? `${base}（条件：${rule.condition}）` : base;
}

function describeApproverRuleBody(rule: ApproverRule): string {
	switch (rule.type) {
		case "user":
			return `${APPROVER_RULE_LABELS.user}（${rule.userIds.length}）`;
		case "role":
			return `${APPROVER_RULE_LABELS.role}（${rule.roleIds.length}）`;
		case "dept_leader":
			return rule.dept === "submitter"
				? "发起人部门负责人"
				: `字段「${rule.fieldKey ?? ""}」部门负责人`;
		case "submitter_leader":
			return APPROVER_RULE_LABELS.submitter_leader;
		case "field":
			return `字段「${rule.fieldKey}」负责人`;
		case "submitter":
			return APPROVER_RULE_LABELS.submitter;
		case "external":
			return APPROVER_RULE_LABELS.external;
	}
}

/** 节点审批人摘要 */
export function describeNodeApprovers(node: FlowNode): string[] {
	if (node.kind === "approve") return node.approver.map(describeApproverRule);
	if (node.kind === "cc") return node.recipients.map(describeApproverRule);
	return [];
}

/**
 * 节点一句话摘要：详情页侧栏、只读流程图与设计器卡片共用同一份文案
 *
 * 放在纯逻辑层而非视图层，避免各页面各写一套 switch 而在新增节点类型时漏改。
 */
export function describeFlowNode(node: FlowNode): string {
	switch (node.kind) {
		case "start":
			return "提交后从这里进入流程";
		case "end":
			return "流程结束，回写审批结果";
		case "cc": {
			const people = describeNodeApprovers(node).join("、");
			return people ? `到达后抄送：${people}` : "未配置抄送人";
		}
		case "auto":
			return node.condition ? `条件：${node.condition}` : "无条件 · 直接通过";
		case "gateway": {
			const parts = [
				GATEWAY_MODE_LABELS[node.mode],
				GATEWAY_DIRECTION_LABELS[node.direction],
			];
			if (node.direction === "join") parts.push(`配对 ${node.pairId}`);
			return parts.join(" · ");
		}
		case "delay": {
			const parts: string[] = ["等待"];
			if (node.hours) parts.push(`${node.hours} 小时`);
			if (node.until) parts.push(`至 ${node.until}`);
			if (node.calendar === "workday") parts.push(CALENDAR_MODE_LABELS.workday);
			return parts.join(" ");
		}
		case "approve": {
			const parts: string[] = [APPROVAL_MODE_LABELS[node.mode]];
			if (node.selfPolicy === "auto" || node.selfPolicy === "skip") {
				parts.push(node.selfPolicy === "auto" ? "自审自动通过" : "自审跳过");
			}
			if (node.rejectStrategy && node.rejectStrategy !== "any") {
				parts.push(REJECT_STRATEGY_LABELS[node.rejectStrategy]);
			}
			if (node.dueHours) parts.push(`${node.dueHours} 小时内处理`);
			if (node.writableFields?.length) {
				parts.push(`可写 ${node.writableFields.length} 个字段`);
			}
			if (node.commentRequired) parts.push("意见必填");
			if (node.timeoutAction && node.timeoutAction !== "none") {
				parts.push(TIMEOUT_ACTION_LABELS[node.timeoutAction]);
			}
			if (node.escalation?.length) {
				parts.push(`超时升级 ${node.escalation.length} 级`);
			}
			if (node.returnTargets?.length) {
				parts.push(`可回退 ${node.returnTargets.length} 个上游节点`);
			}
			const people = describeNodeApprovers(node).join("、");
			if (people) parts.push(people);
			return parts.join(" · ");
		}
	}
}

/** 节点是否已经没有任何出边（结束节点之外） */
export function isDeadEnd(config: ApprovalFlowConfig, nodeId: string): boolean {
	return outgoingEdges(config, nodeId).length === 0;
}
