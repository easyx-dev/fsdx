/**
 * 画布图操作的纯函数：插入节点、拆边、删除守卫
 *
 * 不依赖 React / antd，设计器状态与单测共用；所有函数返回新 config，不改入参。
 */

import {
	type ApprovalFlowConfig,
	type FlowEdge,
	type FlowNode,
	type FlowNodeKind,
	type FlowPoint,
	type GatewayNode,
	LAYOUT_COLUMN_GAP,
	LAYOUT_ROW_GAP,
} from "../schema";

const ORIGIN: FlowPoint = { x: 80, y: 160 };

/** 新建节点的默认形态 */
export function createNode(
	kind: FlowNodeKind,
	id: string,
	position: FlowPoint,
): FlowNode {
	switch (kind) {
		case "start":
			return { kind, id, name: "开始", position };
		case "end":
			return { kind, id, name: "结束", position };
		case "auto":
			return { kind, id, name: "自动通过", position };
		case "cc":
			return {
				kind,
				id,
				name: "抄送",
				position,
				recipients: [{ type: "submitter" }],
			};
		case "gateway":
			return {
				kind,
				id,
				name: gatewayNodeName("parallel", "split"),
				position,
				mode: "parallel",
				direction: "split",
				pairId: id,
			};
		case "delay":
			return { kind, id, name: "延时", position, hours: 8 };
		case "approve":
			return {
				kind,
				id,
				name: "审批",
				position,
				approver: [{ type: "submitter_leader" }],
				mode: "single",
			};
	}
}

/** 网关默认名：按模式与方向推导，改名后不再跟随（用户自定义名优先） */
export function gatewayNodeName(
	mode: GatewayNode["mode"],
	direction: GatewayNode["direction"],
): string {
	const modeLabel =
		mode === "parallel" ? "并行" : mode === "inclusive" ? "包容" : "排他";
	return `${modeLabel}${direction === "split" ? "分流" : "汇合"}`;
}

/** 当前名是否仍是网关默认名（用于改模式/方向时同步跟随） */
export function isDefaultGatewayName(node: GatewayNode): boolean {
	return node.name === gatewayNodeName(node.mode, node.direction);
}

/** 生成不重复的节点 id */
export function nextNodeId(
	config: ApprovalFlowConfig,
	kind: FlowNodeKind,
): string {
	const base = kind === "approve" ? "approve" : kind;
	let index =
		config.nodes.filter((node) => node.id.startsWith(base)).length + 1;
	while (config.nodes.some((node) => node.id === `${base}_${index}`))
		index += 1;
	return `${base}_${index}`;
}

/** 生成不重复的边 id */
export function uniqueEdgeId(config: ApprovalFlowConfig, base: string): string {
	if (!config.edges.some((edge) => edge.id === base)) return base;
	let index = 2;
	while (config.edges.some((edge) => edge.id === `${base}_${index}`))
		index += 1;
	return `${base}_${index}`;
}

/** 连线中点：插入节点与拆边共用 */
function midpoint(from: FlowPoint, to: FlowPoint): FlowPoint {
	return {
		x: Math.round((from.x + to.x) / 2),
		y: Math.round((from.y + to.y) / 2),
	};
}

/**
 * 选出「加节点」要拆接的边：
 * 单出边直接串联；多出边时只拆兜底边（无兜底则返回 undefined，改为新增兜底分支）。
 */
function pickSpliceEdge(outgoing: readonly FlowEdge[]): FlowEdge | undefined {
	if (outgoing.length === 1) return outgoing[0];
	return outgoing.find((edge) => edge.isDefault);
}

/** 新节点落位：拆边取中点，追加兜底分支则排到既有分支下方 */
function positionAfter(
	config: ApprovalFlowConfig,
	anchor: FlowNode,
	outgoing: readonly FlowEdge[],
	splice: FlowEdge | undefined,
): FlowPoint {
	if (splice) {
		const target = config.nodes.find((node) => node.id === splice.target);
		if (target) return midpoint(anchor.position, target.position);
	}
	const siblings = splice ? 0 : outgoing.length;
	return {
		x: anchor.position.x + LAYOUT_COLUMN_GAP,
		y: anchor.position.y + 40 + siblings * LAYOUT_ROW_GAP,
	};
}

/** 锚点之后接新节点：返回新的边数组 */
function connectAfter(
	config: ApprovalFlowConfig,
	anchor: FlowNode,
	outgoing: readonly FlowEdge[],
	id: string,
): readonly FlowEdge[] {
	const splice = pickSpliceEdge(outgoing);
	if (splice) {
		const edges = config.edges.map((edge) =>
			edge.id === splice.id ? { ...edge, target: id } : edge,
		);
		return [
			...edges,
			{
				id: uniqueEdgeId(config, `edge_${id}_${splice.target}`),
				source: id,
				target: splice.target,
			},
		];
	}
	return [
		...config.edges,
		{
			id: uniqueEdgeId(config, `edge_${anchor.id}_${id}`),
			source: anchor.id,
			target: id,
			// 已有条件分支且无兜底：新节点必须排在兜底位置，避免无条件边抢在条件边之前命中
			isDefault: outgoing.length > 0 ? true : undefined,
		},
	];
}

/** 在锚点节点之后插入新节点，返回新 config 与新节点 id */
export function insertNodeAfter(
	config: ApprovalFlowConfig,
	kind: FlowNodeKind,
	anchorId: string,
): { config: ApprovalFlowConfig; nodeId: string } {
	const anchor =
		config.nodes.find((node) => node.id === anchorId) ??
		config.nodes.find((node) => node.kind === "start") ??
		config.nodes[0];
	const id = nextNodeId(config, kind);
	const outgoing = anchor
		? config.edges.filter((edge) => edge.source === anchor.id)
		: [];
	const splice = anchor ? pickSpliceEdge(outgoing) : undefined;
	const position = anchor
		? positionAfter(config, anchor, outgoing, splice)
		: ORIGIN;
	const node = createNode(kind, id, position);
	return {
		config: {
			...config,
			nodes: [...config.nodes, node],
			edges:
				anchor && anchor.kind !== "end"
					? connectAfter(config, anchor, outgoing, id)
					: config.edges,
		},
		nodeId: id,
	};
}

/**
 * 从锚点新增一条并行分支：新建节点 + 一条出边，并把选中落到该连线上供配条件。
 * 结束节点不能有出边；新边默认无条件，需在连线配置里补条件或改为兜底。
 */
export function addBranch(
	config: ApprovalFlowConfig,
	anchorId: string,
	kind: FlowNodeKind,
): {
	config: ApprovalFlowConfig;
	nodeId: string;
	edgeId: string;
} | null {
	const anchor = config.nodes.find((node) => node.id === anchorId);
	if (!anchor || anchor.kind === "end") return null;
	const outgoing = config.edges.filter((edge) => edge.source === anchor.id);
	const id = nextNodeId(config, kind);
	const node = createNode(kind, id, {
		x: anchor.position.x + LAYOUT_COLUMN_GAP,
		y: anchor.position.y + 40 + outgoing.length * LAYOUT_ROW_GAP,
	});
	const edgeId = uniqueEdgeId(config, `edge_${anchor.id}_${id}`);
	return {
		config: {
			...config,
			nodes: [...config.nodes, node],
			edges: [...config.edges, { id: edgeId, source: anchor.id, target: id }],
		},
		nodeId: id,
		edgeId,
	};
}

/** 在指定连线上插入新节点（拆边）：原边保留条件与兜底语义，新边无条件续接 */ export function insertNodeOnEdge(
	config: ApprovalFlowConfig,
	edgeId: string,
	kind: FlowNodeKind,
): { config: ApprovalFlowConfig; nodeId: string } | null {
	const edge = config.edges.find((item) => item.id === edgeId);
	if (!edge) return null;
	const source = config.nodes.find((node) => node.id === edge.source);
	const target = config.nodes.find((node) => node.id === edge.target);
	const id = nextNodeId(config, kind);
	const node = createNode(
		kind,
		id,
		source && target ? midpoint(source.position, target.position) : ORIGIN,
	);
	return {
		config: {
			...config,
			nodes: [...config.nodes, node],
			edges: [
				...config.edges.map((item) =>
					item.id === edge.id ? { ...item, target: id } : item,
				),
				{
					id: uniqueEdgeId(config, `edge_${id}_${edge.target}`),
					source: id,
					target: edge.target,
				},
			],
		},
		nodeId: id,
	};
}

/** 能否删除节点：开始节点不可删；结束节点至少要保留一个 */
export function canRemoveNode(
	config: ApprovalFlowConfig,
	nodeId: string,
): boolean {
	const node = config.nodes.find((item) => item.id === nodeId);
	if (!node) return false;
	if (node.kind === "start") return false;
	if (node.kind === "end") {
		return config.nodes.filter((item) => item.kind === "end").length > 1;
	}
	return true;
}
