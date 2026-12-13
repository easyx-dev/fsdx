/**
 * 画布自动布局：按开始节点的 BFS 层级横向排布
 *
 * 不引入图布局库：审批流程规模小（≤200 节点），分层排布足够稳定，
 * 且结果写回 DSL 后用户仍可手动拖拽覆盖。
 */

import type { ApprovalFlowConfig, FlowNode } from "./flow.types";

/** 相邻层级与同层节点的间距 */
export const LAYOUT_COLUMN_GAP = 260;
export const LAYOUT_ROW_GAP = 130;
export const LAYOUT_ORIGIN = { x: 80, y: 160 } as const;

/**
 * 计算每个节点的层级（从 start 出发取最长路径，无法到达的排到最后一层）
 *
 * 取最长路径而非最短距离，汇合节点才会落在所有并行分支之后，菱形结构不会重叠。
 * 最长路径只按拓扑序松弛：流程成环（lint 只提示、不阻止连线）时拓扑序推进不完，
 * 此时退回上面已算出的最短层级——环上的层级会无限增大，loop 会让调用方直接挂住。
 */
export function flowLevels(config: ApprovalFlowConfig): Map<string, number> {
	const adjacency = new Map<string, string[]>();
	for (const node of config.nodes) adjacency.set(node.id, []);
	for (const edge of config.edges)
		adjacency.get(edge.source)?.push(edge.target);

	const levels = new Map<string, number>();
	const start = config.nodes.find((node) => node.kind === "start");
	if (start) {
		// 最短层级：环路下同样收敛，兼作最长路径不可用时的回退结果
		levels.set(start.id, 0);
		const queue = [start.id];
		while (queue.length > 0) {
			const current = queue.shift() as string;
			const level = levels.get(current) ?? 0;
			for (const next of adjacency.get(current) ?? []) {
				if (levels.has(next)) continue;
				levels.set(next, level + 1);
				queue.push(next);
			}
		}

		const indegree = new Map<string, number>();
		for (const node of config.nodes) indegree.set(node.id, 0);
		for (const edge of config.edges)
			indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
		const ready = config.nodes
			.filter((node) => (indegree.get(node.id) ?? 0) === 0)
			.map((node) => node.id);
		const order: string[] = [];
		while (ready.length > 0) {
			const current = ready.shift() as string;
			order.push(current);
			for (const next of adjacency.get(current) ?? []) {
				const remaining = (indegree.get(next) ?? 0) - 1;
				indegree.set(next, remaining);
				if (remaining === 0) ready.push(next);
			}
		}

		// 拓扑序覆盖全部节点 = 无环，可安全取最长路径
		if (order.length === config.nodes.length) {
			for (const id of order) {
				const level = levels.get(id);
				if (level === undefined) continue;
				for (const next of adjacency.get(id) ?? []) {
					const candidate = level + 1;
					const known = levels.get(next);
					if (known === undefined || candidate > known) {
						levels.set(next, candidate);
					}
				}
			}
		}
	}
	const maxLevel = Math.max(-1, ...levels.values());
	for (const node of config.nodes) {
		if (!levels.has(node.id)) levels.set(node.id, maxLevel + 1);
	}
	return levels;
}

/** 重新排布所有节点坐标，返回新的流程对象（不改原对象） */
export function autoLayoutFlow(config: ApprovalFlowConfig): ApprovalFlowConfig {
	const levels = flowLevels(config);
	const rows = new Map<number, number>();
	const nodes: FlowNode[] = config.nodes.map((node) => {
		const level = levels.get(node.id) ?? 0;
		const row = rows.get(level) ?? 0;
		rows.set(level, row + 1);
		return {
			...node,
			position: {
				x: LAYOUT_ORIGIN.x + level * LAYOUT_COLUMN_GAP,
				y: LAYOUT_ORIGIN.y + row * LAYOUT_ROW_GAP,
			},
		};
	});
	return { ...config, nodes };
}
