/**
 * 回退目标校验：候选清单与合法性（只允许回退到上游的审批节点）
 */

import type { ApprovalFlowConfig, FlowIssue } from "./flow.types";
import { issue, nodeLabel, reachableFrom } from "./lint-graph";

/**
 * 某节点的上游候选（回退目标用）
 *
 * 只列审批节点：回退到汇合网关会让重入令牌缺分支组、回退到延时/自动/抄送节点没有「重新处理」
 * 的语义，这些都不是合法回退目标。
 */
export function listUpstreamNodes(
	config: ApprovalFlowConfig,
	nodeId: string,
): Array<{ id: string; name: string }> {
	const upstream = reachableFrom(config, [nodeId], "backward");
	return config.nodes
		.filter(
			(node) =>
				node.id !== nodeId && node.kind === "approve" && upstream.has(node.id),
		)
		.map((node) => ({ id: node.id, name: nodeLabel(node) }));
}

/** 校验回退目标：必须是当前节点的上游可达节点，且不能是开始/结束节点 */
export function checkReturnTargets(config: ApprovalFlowConfig): FlowIssue[] {
	const issues: FlowIssue[] = [];
	const nodeMap = new Map(config.nodes.map((node) => [node.id, node]));
	for (const node of config.nodes) {
		if (node.kind !== "approve" || !node.returnTargets?.length) continue;
		const upstream = reachableFrom(config, [node.id], "backward");
		for (const targetId of node.returnTargets) {
			const target = nodeMap.get(targetId);
			if (!target) {
				issues.push(
					issue(
						"return_target_missing",
						`节点「${node.name}」的回退目标「${targetId}」不存在`,
						"error",
						`nodes.${node.id}.returnTargets`,
					),
				);
				continue;
			}
			if (target.kind !== "approve") {
				issues.push(
					issue(
						"return_target_kind",
						`节点「${node.name}」的回退目标「${nodeLabel(target)}」不是审批节点`,
						"error",
						`nodes.${node.id}.returnTargets`,
					),
				);
				continue;
			}
			if (!upstream.has(targetId)) {
				issues.push(
					issue(
						"return_target_not_upstream",
						`节点「${node.name}」的回退目标「${nodeLabel(target)}」不在其上游，回退后无法回到本节点`,
						"error",
						`nodes.${node.id}.returnTargets`,
					),
				);
			}
		}
	}
	return issues;
}
