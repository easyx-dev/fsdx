/**
 * 画布图操作纯函数的单测：拆边串联、兜底分支、连线插入与删除守卫
 */

import { describe, expect, it } from "vitest";
import type { ApprovalFlowConfig, FlowEdge, FlowNode } from "../../schema";
import {
	addBranch,
	canRemoveNode,
	createNode,
	insertNodeAfter,
	insertNodeOnEdge,
	nextNodeId,
	uniqueEdgeId,
} from "../graph-ops";

function flow(nodes: FlowNode[], edges: FlowEdge[]): ApprovalFlowConfig {
	return { version: 1, emptyApproverPolicy: "error", nodes, edges };
}

const start: FlowNode = {
	kind: "start",
	id: "start",
	name: "开始",
	position: { x: 0, y: 0 },
};

const approve1: FlowNode = {
	kind: "approve",
	id: "approve_1",
	name: "审批",
	position: { x: 260, y: 0 },
	approver: [{ type: "submitter_leader" }],
	mode: "single",
};

const end: FlowNode = {
	kind: "end",
	id: "end",
	name: "结束",
	position: { x: 520, y: 0 },
};

describe("insertNodeAfter", () => {
	it("单出边时拆边串联：原边改接新节点，再补一条到原目标", () => {
		const base = flow(
			[start, approve1],
			[{ id: "edge_start_approve_1", source: "start", target: "approve_1" }],
		);
		const result = insertNodeAfter(base, "cc", "start");
		expect(result.nodeId).toBe("cc_1");
		const edge = result.config.edges.find(
			(item) => item.id === "edge_start_approve_1",
		);
		expect(edge?.target).toBe("cc_1");
		expect(
			result.config.edges.find(
				(item) => item.source === "cc_1" && item.target === "approve_1",
			),
		).toBeTruthy();
		const node = result.config.nodes.find((item) => item.id === "cc_1");
		expect(node?.position).toEqual({ x: 130, y: 0 });
	});

	it("无出边时直接连到锚点", () => {
		const base = flow([start], []);
		const result = insertNodeAfter(base, "approve", "start");
		expect(result.config.edges).toHaveLength(1);
		expect(result.config.edges[0]?.source).toBe("start");
		expect(result.config.edges[0]?.target).toBe(result.nodeId);
	});

	it("多出边且无兜底时新增兜底分支，不改动条件边", () => {
		const approve2: FlowNode = {
			...approve1,
			id: "approve_2",
			position: { x: 520, y: 260 },
		};
		const base = flow(
			[start, approve1, approve2, end],
			[
				{ id: "edge_to_end", source: "approve_1", target: "end" },
				{ id: "edge_to_approve_2", source: "approve_1", target: "approve_2" },
			],
		);
		const result = insertNodeAfter(base, "auto", "approve_1");
		const created = result.config.edges.find(
			(item) => item.target === result.nodeId,
		);
		expect(created?.isDefault).toBe(true);
		expect(
			result.config.edges.find((item) => item.id === "edge_to_end")?.target,
		).toBe("end");
		const node = result.config.nodes.find((item) => item.id === result.nodeId);
		expect(node?.position).toEqual({ x: 520, y: 300 });
	});

	it("多出边且有兜底时插进兜底边中间", () => {
		const approve2: FlowNode = {
			...approve1,
			id: "approve_2",
			position: { x: 520, y: 260 },
		};
		const base = flow(
			[start, approve1, approve2],
			[
				{
					id: "edge_conditional",
					source: "approve_1",
					target: "approve_2",
					condition: "amount > 1000",
					priority: 10,
				},
				{
					id: "edge_default",
					source: "approve_1",
					target: "approve_2",
					isDefault: true,
				},
			],
		);
		const result = insertNodeAfter(base, "cc", "approve_1");
		expect(
			result.config.edges.find((item) => item.id === "edge_default")?.target,
		).toBe(result.nodeId);
		expect(
			result.config.edges.find((item) => item.id === "edge_conditional")
				?.condition,
		).toBe("amount > 1000");
		expect(
			result.config.edges.find(
				(item) => item.source === result.nodeId && item.target === "approve_2",
			),
		).toBeTruthy();
		const node = result.config.nodes.find((item) => item.id === result.nodeId);
		expect(node?.position).toEqual({ x: 390, y: 130 });
	});

	it("结束节点之后不建边", () => {
		const base = flow(
			[start, end],
			[{ id: "edge", source: "start", target: "end" }],
		);
		const result = insertNodeAfter(base, "approve", "end");
		expect(result.config.edges).toHaveLength(1);
	});
});

describe("addBranch", () => {
	it("从节点新增并行分支并返回新连线 id，原链路不变", () => {
		const base = flow(
			[start, approve1, end],
			[{ id: "edge_start_approve_1", source: "start", target: "approve_1" }],
		);
		const result = addBranch(base, "start", "cc");
		expect(result).not.toBeNull();
		if (!result) return;
		expect(result.config.nodes).toHaveLength(4);
		const branchEdge = result.config.edges.find(
			(edge) => edge.id === result.edgeId,
		);
		expect(branchEdge?.source).toBe("start");
		expect(branchEdge?.target).toBe(result.nodeId);
		expect(branchEdge?.condition).toBeUndefined();
		expect(branchEdge?.isDefault).toBeUndefined();
		expect(
			result.config.edges.find((edge) => edge.id === "edge_start_approve_1")
				?.target,
		).toBe("approve_1");
		const node = result.config.nodes.find((item) => item.id === result.nodeId);
		expect(node?.position).toEqual({ x: 260, y: 40 + 130 });
	});

	it("结束节点不能新增分支", () => {
		expect(addBranch(flow([start, end], []), "end", "cc")).toBeNull();
	});
});

describe("insertNodeOnEdge", () => {
	it("拆边后保留原边的条件与兜底，新边无条件续接", () => {
		const base = flow(
			[start, end],
			[
				{
					id: "edge_start_end",
					source: "start",
					target: "end",
					condition: "amount > 0",
					label: "有金额",
					priority: 5,
					isDefault: true,
				},
			],
		);
		const result = insertNodeOnEdge(base, "edge_start_end", "approve");
		expect(result).not.toBeNull();
		if (!result) return;
		const first = result.config.edges.find(
			(item) => item.id === "edge_start_end",
		);
		expect(first?.target).toBe(result.nodeId);
		expect(first?.condition).toBe("amount > 0");
		expect(first?.isDefault).toBe(true);
		const second = result.config.edges.find(
			(item) => item.source === result.nodeId && item.target === "end",
		);
		expect(second?.condition).toBeUndefined();
		const node = result.config.nodes.find((item) => item.id === result.nodeId);
		expect(node?.position).toEqual({ x: 260, y: 0 });
	});

	it("边不存在时返回 null", () => {
		expect(
			insertNodeOnEdge(flow([start, end], []), "missing", "cc"),
		).toBeNull();
	});
});

describe("canRemoveNode", () => {
	it("开始节点不可删，普通节点可删", () => {
		const base = flow([start, approve1, end], []);
		expect(canRemoveNode(base, "start")).toBe(false);
		expect(canRemoveNode(base, "approve_1")).toBe(true);
	});

	it("start 判断按 kind 而非 id", () => {
		const custom: FlowNode = { ...start, id: "begin" };
		expect(canRemoveNode(flow([custom], []), "begin")).toBe(false);
	});

	it("只剩一个结束节点时不可删，有多个时可删", () => {
		const single = flow([start, end], []);
		expect(canRemoveNode(single, "end")).toBe(false);
		const secondEnd: FlowNode = {
			kind: "end",
			id: "end_2",
			name: "结束",
			position: { x: 600, y: 0 },
		};
		const multiple = flow([start, end, secondEnd], []);
		expect(canRemoveNode(multiple, "end")).toBe(true);
		expect(canRemoveNode(multiple, "end_2")).toBe(true);
	});
});

describe("id 生成", () => {
	it("节点 id 跳过已占用序号", () => {
		const approve2: FlowNode = { ...approve1, id: "approve_2" };
		const base = flow([start, approve1, approve2], []);
		expect(nextNodeId(base, "approve")).toBe("approve_3");
	});

	it("边 id 冲突时追加序号", () => {
		const base = flow(
			[start, end],
			[{ id: "edge_a_b", source: "start", target: "end" }],
		);
		expect(uniqueEdgeId(base, "edge_a_b")).toBe("edge_a_b_2");
	});
});

describe("createNode", () => {
	it("审批节点带默认审批人与单人模式", () => {
		const node = createNode("approve", "approve_9", { x: 0, y: 0 });
		expect(node.kind).toBe("approve");
		if (node.kind !== "approve") return;
		expect(node.mode).toBe("single");
		expect(node.approver).toEqual([{ type: "submitter_leader" }]);
	});

	it("抄送节点默认抄送发起人", () => {
		const node = createNode("cc", "cc_1", { x: 0, y: 0 });
		if (node.kind !== "cc") return;
		expect(node.recipients).toEqual([{ type: "submitter" }]);
	});
});
