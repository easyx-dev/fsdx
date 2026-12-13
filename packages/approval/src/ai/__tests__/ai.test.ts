import { describe, expect, it } from "vitest";
import { createEmptyFlow, parseApprovalFlow } from "../../schema";
import {
	applyFlowOperations,
	extractFlowPatch,
	stripFlowPatch,
} from "../index";

describe("extractFlowPatch", () => {
	it("提取最后一个合法补丁块并剥离正文", () => {
		const reply = [
			"先加一个财务节点。",
			"```json",
			'{ "op": "add_node", "node": { "kind": "auto", "id": "auto_1", "name": "自动", "position": { "x": 1, "y": 2 }, "condition": "amount > 1" } }',
			"```",
		].join("\n");
		const result = extractFlowPatch(reply);
		expect(result.operations).toHaveLength(1);
		expect(result.operations[0]).toMatchObject({ op: "add_node" });
		expect(result.text).toBe("先加一个财务节点。");
	});

	it("非法块记为错误但不抛错", () => {
		const result = extractFlowPatch("```json\n{ not json }\n```");
		expect(result.operations).toHaveLength(0);
		expect(result.errors.length).toBeGreaterThan(0);
	});

	it("stripFlowPatch 只去代码块", () => {
		expect(stripFlowPatch("说明\n```json\n{}\n```")).toBe("说明");
	});
});

describe("applyFlowOperations", () => {
	it("整条替换后结构合法", () => {
		const next = createEmptyFlow();
		const result = applyFlowOperations(createEmptyFlow(), [
			{ op: "set_flow", config: JSON.parse(JSON.stringify(next)) },
		]);
		expect(result.errors).toEqual([]);
		expect(parseApprovalFlow(result.config).ok).toBe(true);
	});

	it("新增节点并按优先级连线", () => {
		const base = createEmptyFlow();
		const result = applyFlowOperations(base, [
			{
				op: "add_node",
				node: {
					kind: "approve",
					id: "finance",
					name: "财务",
					position: { x: 400, y: 300 },
					approver: [{ type: "role", roleIds: [] }],
					mode: "all",
				},
			},
			{
				op: "connect",
				id: "e_f",
				source: "approve_1",
				target: "finance",
				condition: "amount > 10000",
				priority: 10,
			},
			{ op: "connect", id: "e_end", source: "finance", target: "end" },
		]);
		expect(result.errors.length).toBeGreaterThan(0); // roleIds 为空 + 节点无出边（除 finance 外）等结构问题
		expect(result.config.nodes.some((node) => node.id === "finance")).toBe(
			true,
		);
	});

	it("不允许删除开始节点", () => {
		const result = applyFlowOperations(createEmptyFlow(), [
			{ op: "remove_node", id: "start" },
		]);
		expect(result.errors.some((error) => error.includes("开始节点"))).toBe(
			true,
		);
	});

	it("断开连线", () => {
		const base = createEmptyFlow();
		const result = applyFlowOperations(base, [
			{ op: "disconnect", id: "edge_approve_1_end" },
		]);
		expect(result.config.edges).toHaveLength(1);
	});
});
