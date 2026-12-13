/**
 * 网关专项校验：配对完整性、汇合可达与嵌套限制
 */

import type { ApprovalFlowConfig, FlowIssue, FlowNode } from "./flow.types";
import { issue, nodeLabel, reachableFrom } from "./lint-graph";

/** 校验网关配对的完整性：一个 pairId 恰好一个分流与一个汇合，模式一致且能收敛 */
export function checkGatewayPairs(config: ApprovalFlowConfig): FlowIssue[] {
	const issues: FlowIssue[] = [];
	const groups = new Map<
		string,
		Array<Extract<FlowNode, { kind: "gateway" }>>
	>();
	for (const node of config.nodes) {
		if (node.kind !== "gateway") continue;
		const list = groups.get(node.pairId) ?? [];
		list.push(node);
		groups.set(node.pairId, list);
	}

	for (const [pairId, list] of groups) {
		const splits = list.filter((node) => node.direction === "split");
		const joins = list.filter((node) => node.direction === "join");
		const anchor = list[0].id;
		if (splits.length !== 1 || joins.length !== 1) {
			issues.push(
				issue(
					"gateway_pair_shape",
					`网关配对「${pairId}」需要恰好一个分流与一个汇合节点`,
					"error",
					`nodes.${anchor}.pairId`,
				),
			);
			continue;
		}
		const split = splits[0];
		const join = joins[0];
		if (split.mode !== join.mode) {
			issues.push(
				issue(
					"gateway_pair_mode",
					`网关配对「${pairId}」的分流与汇合模式不一致`,
					"error",
					`nodes.${join.id}.mode`,
				),
			);
		}
		const downstream = reachableFrom(config, [split.id], "forward");
		if (!downstream.has(join.id)) {
			issues.push(
				issue(
					"gateway_join_unreachable",
					`汇合网关「${nodeLabel(join)}」不在分流网关「${nodeLabel(split)}」的下游`,
					"error",
					`nodes.${join.id}`,
				),
			);
		}
	}
	return issues;
}

/**
 * 校验并行网关不嵌套
 *
 * 令牌只带一层分支组标识（`splitNodeId#entrySeq`），嵌套时内层分流消费掉外层令牌，
 * 会让外层汇合把它当成死路径而提前放行。因此显式禁止：一个非排他分流网关不能出现在
 * 另一个非排他分流网关的「未汇合区域内」。
 */
export function checkNestedParallelSplits(
	config: ApprovalFlowConfig,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	const gateways = config.nodes.filter(
		(node): node is Extract<FlowNode, { kind: "gateway" }> =>
			node.kind === "gateway",
	);
	for (const outer of gateways) {
		if (outer.direction !== "split" || outer.mode === "exclusive") continue;
		const pair = gateways.find(
			(node) =>
				node.pairId === outer.pairId &&
				node.direction === "join" &&
				node.id !== outer.id,
		);
		if (!pair) continue;
		// 排除配对汇合之后，剩余可达区域即为「分支区」
		const branchArea = reachableFrom(
			config,
			[outer.id],
			"forward",
			new Set([pair.id]),
		);
		const nested = gateways.filter(
			(node) =>
				node.id !== outer.id &&
				node.direction === "split" &&
				node.mode !== "exclusive" &&
				branchArea.has(node.id),
		);
		for (const inner of nested) {
			issues.push(
				issue(
					"nested_parallel_split",
					`分流网关「${nodeLabel(inner)}」嵌套在「${nodeLabel(outer)}」的分支内，令牌只支持一层分支组；请拆成两条独立流程`,
					"error",
					`nodes.${inner.id}`,
				),
			);
		}
	}
	return issues;
}
