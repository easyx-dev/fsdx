/**
 * 审批流程的语义校验入口：图结构、字段引用与节点配置完整性
 *
 * 结构校验（zod）只负责形状；这里负责「流程能不能跑通」——
 * 有环、不可达、无法结束、条件引用了不存在的字段，都必须在发布前拦下。
 * 专项规则按图结构 / 网关 / 回退目标拆到 lint-graph、lint-gateway、lint-return。
 */

import { describeFlowNode } from "./engine";
import type {
	ApprovalFlowConfig,
	FlowIssue,
	FlowNodeSummary,
	FlowValidationOptions,
} from "./flow.types";
import { checkGatewayPairs, checkNestedParallelSplits } from "./lint-gateway";
import {
	checkExpressions,
	checkNodeConfig,
	checkNodeConnectivity,
	findCycleNodeIds,
	issue,
	nodeLabel,
	reachableFrom,
} from "./lint-graph";
import { checkReturnTargets } from "./lint-return";

export { collectFlowFieldRefs } from "./lint-graph";
export { listUpstreamNodes } from "./lint-return";

/**
 * 校验流程定义
 * fields 缺省时跳过字段引用检查（发布时必须提供主体字段描述）
 */
export function validateFlow(
	config: ApprovalFlowConfig,
	options: FlowValidationOptions = {},
): FlowIssue[] {
	const nodeMap = new Map(config.nodes.map((node) => [node.id, node]));
	const fieldMap = options.fields
		? new Map(options.fields.map((field) => [field.key, field]))
		: undefined;

	const issues: FlowIssue[] = [];
	const cycles = findCycleNodeIds(config);
	for (const id of cycles) {
		const node = nodeMap.get(id);
		issues.push(
			issue(
				"cycle",
				`节点「${node ? nodeLabel(node) : id}」参与了循环连线，流程可能无法结束`,
				"error",
				`nodes.${id}`,
			),
		);
	}
	issues.push(...checkNodeConnectivity(config));

	const start = config.nodes.find((node) => node.kind === "start");
	if (start) {
		const forward = reachableFrom(config, [start.id], "forward");
		for (const node of config.nodes) {
			if (!forward.has(node.id)) {
				issues.push(
					issue(
						"node_not_reachable",
						`节点「${nodeLabel(node)}」从开始节点不可达`,
						"error",
						`nodes.${node.id}`,
					),
				);
			}
		}
	}
	const endIds = config.nodes
		.filter((node) => node.kind === "end")
		.map((n) => n.id);
	if (endIds.length > 0) {
		const backward = reachableFrom(config, endIds, "backward");
		for (const node of config.nodes) {
			if (!backward.has(node.id)) {
				issues.push(
					issue(
						"node_cannot_finish",
						`节点「${nodeLabel(node)}」无法到达结束节点`,
						"error",
						`nodes.${node.id}`,
					),
				);
			}
		}
	}

	issues.push(...checkNodeConfig(config, fieldMap));
	issues.push(...checkGatewayPairs(config));
	issues.push(...checkNestedParallelSplits(config));
	issues.push(...checkReturnTargets(config));
	issues.push(...checkExpressions(config, fieldMap));

	// 去重：同一节点既不可达又无入边时只报一次同类问题
	const seen = new Set<string>();
	return issues.filter((item) => {
		const key = `${item.code}:${item.path ?? ""}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

/** 是否存在阻断发布的问题 */
export function hasBlockingFlowIssue(issues: readonly FlowIssue[]): boolean {
	return issues.some((item) => item.severity === "error");
}

/** 把校验问题格式化为可回灌给 AI 的文本 */
export function formatFlowIssuesForAi(issues: readonly FlowIssue[]): string {
	return issues
		.map((item) => `- ${item.path ? `[${item.path}] ` : ""}${item.message}`)
		.join("\n");
}

/** 节点摘要：列表页、只读图与 AI 上下文共用 */
export function summarizeFlowNodes(
	config: ApprovalFlowConfig,
): FlowNodeSummary[] {
	return config.nodes.map((node) => ({
		id: node.id,
		kind: node.kind,
		name: nodeLabel(node),
		approverLabels:
			node.kind === "approve"
				? node.approver.map((rule) => rule.type)
				: node.kind === "cc"
					? node.recipients.map((rule) => rule.type)
					: [],
		mode: node.kind === "approve" ? node.mode : null,
		dueHours: node.kind === "approve" ? node.dueHours : undefined,
		detail: describeFlowNode(node),
	}));
}
