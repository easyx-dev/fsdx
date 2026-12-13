/**
 * 画布图映射：把 DSL 转成 xyflow 的节点/连线（含校验标记与并行分支配色）
 *
 * 与画布组件分离，便于单独演进映射规则，组件只负责交互与菜单。
 */

import { type Edge, MarkerType } from "@xyflow/react";
import type { ApprovalFlowConfig, FlowIssue, FlowProgress } from "../schema";
import type { ApprovalCanvasNode } from "./FlowNodeCard";

export type ApprovalCanvasEdge = Edge<Record<string, unknown>>;

/** 画布上的校验标记：节点 / 连线分别聚合 message */
export interface IssueMark {
	severity: "error" | "warn";
	messages: string[];
}

export function issueMarksByTarget(issues: readonly FlowIssue[]): {
	nodes: Map<string, IssueMark>;
	edges: Map<string, IssueMark>;
} {
	const nodes = new Map<string, IssueMark>();
	const edges = new Map<string, IssueMark>();
	const add = (
		map: Map<string, IssueMark>,
		id: string,
		issue: FlowIssue,
	): void => {
		const mark = map.get(id);
		if (!mark) {
			map.set(id, {
				severity: issue.severity === "error" ? "error" : "warn",
				messages: [issue.message],
			});
			return;
		}
		if (issue.severity === "error") mark.severity = "error";
		mark.messages.push(issue.message);
	};
	for (const issue of issues) {
		const [scope, id] = (issue.path ?? "").split(".");
		if (!id) continue;
		if (scope === "nodes") add(nodes, id, issue);
		else if (scope === "edges") add(edges, id, issue);
	}
	return { nodes, edges };
}

/** 把 DSL 映射为画布节点/连线（带校验标记与并行分支配色） */
export function toCanvasGraph(
	config: ApprovalFlowConfig,
	progress?: FlowProgress,
	marks?: { nodes: Map<string, IssueMark>; edges: Map<string, IssueMark> },
	options?: {
		/** 并行分支配色（来自主题 token），按配对顺序取色 */
		branchColors?: readonly string[];
	},
): { nodes: ApprovalCanvasNode[]; edges: ApprovalCanvasEdge[] } {
	const nodes: ApprovalCanvasNode[] = config.nodes.map((node) => {
		const mark = marks?.nodes.get(node.id);
		return {
			id: node.id,
			type: "approval",
			position: { x: node.position.x, y: node.position.y },
			data: {
				node,
				progress: progress?.nodeStates[node.id],
				issue: mark?.severity,
				issueMessages: mark?.messages,
			},
		};
	});

	// 并行分支配色：同一 pairId 的连线同色，汇合入边用虚线暗示「收齐才放行」
	const pairOfNode = new Map<string, string>();
	const pairOrder = new Map<string, number>();
	for (const node of config.nodes) {
		if (node.kind !== "gateway") continue;
		pairOfNode.set(node.id, node.pairId);
		if (!pairOrder.has(node.pairId)) {
			pairOrder.set(node.pairId, pairOrder.size);
		}
	}
	const branchColors = options?.branchColors ?? [];
	const colorOfPair = (pairId: string): string | undefined => {
		if (branchColors.length === 0) return undefined;
		const index = pairOrder.get(pairId) ?? 0;
		return branchColors[index % branchColors.length];
	};
	const joinNodeIds = new Set(
		config.nodes
			.filter((node) => node.kind === "gateway" && node.direction === "join")
			.map((node) => node.id),
	);

	const edges: ApprovalCanvasEdge[] = config.edges.map((edge) => {
		const state = progress?.edgeStates?.[edge.id];
		const pairId =
			pairOfNode.get(edge.source) ?? pairOfNode.get(edge.target) ?? undefined;
		const branchColor = pairId ? colorOfPair(pairId) : undefined;
		const strokeDasharray =
			joinNodeIds.has(edge.target) && branchColor ? "6 4" : undefined;
		return {
			id: edge.id,
			source: edge.source,
			target: edge.target,
			label: edge.condition ? (edge.label ?? edge.condition) : undefined,
			labelBgPadding: [4, 2] as [number, number],
			labelStyle: { fontSize: 11, color: branchColor },
			animated: state === "taken",
			style:
				state === "taken" || branchColor || strokeDasharray
					? {
							strokeWidth: state === "taken" ? 2 : undefined,
							stroke: branchColor,
							strokeDasharray,
						}
					: undefined,
			markerEnd: { type: MarkerType.ArrowClosed, color: branchColor },
			data: pairId ? { pairId } : undefined,
		};
	});
	return { nodes, edges };
}
