import { describe, expect, it } from "vitest";
import {
	createEmptyFlow,
	decideJoin,
	decideNodeOutcome,
	diffFlowValues,
	formatFlowValue,
	hasBlockingFlowIssue,
	parseApprovalFlow,
	selectNextEdge,
	selectNextEdges,
	summarizeFlowChanges,
	validateFlow,
} from "..";
import type { ApprovalFlowConfig, FlowNode } from "../flow.types";
import { autoLayoutFlow, flowLevels } from "../layout";

/** 构造一条 开始 → 审批 → 结束 的最小流程 */
function baseFlow(): ApprovalFlowConfig {
	return createEmptyFlow();
}

describe("parseApprovalFlow", () => {
	it("空流程结构合法", () => {
		const result = parseApprovalFlow(baseFlow());
		expect(result.ok).toBe(true);
	});

	it("节点 id 重复报错", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "auto",
					id: "approve_1",
					name: "重复",
					position: { x: 0, y: 0 },
				},
			],
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.issues.some((item) => item.message.includes("重复"))).toBe(
			true,
		);
	});

	it("缺少开始节点报错", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			nodes: flow.nodes.filter((node) => node.kind !== "start"),
			edges: [],
		});
		expect(result.ok).toBe(false);
	});

	it("连线指向不存在的节点报错", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			edges: [{ id: "e1", source: "start", target: "missing" }, ...flow.edges],
		});
		expect(result.ok).toBe(false);
	});

	it("自环连线报错", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			edges: [{ id: "e1", source: "start", target: "start" }],
		});
		expect(result.ok).toBe(false);
	});

	it("条件表达式语法错误报错", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			edges: [
				{ id: "e1", source: "start", target: "approve_1", condition: "1 +" },
			],
		});
		expect(result.ok).toBe(false);
	});

	it("字段部门规则缺少字段报错", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			nodes: flow.nodes.map((node) =>
				node.kind === "approve"
					? { ...node, approver: [{ type: "dept_leader", dept: "field" }] }
					: node,
			),
		});
		expect(result.ok).toBe(false);
	});
});

describe("validateFlow", () => {
	const fields = [
		{ key: "amount", label: "金额" },
		{ key: "deptId", label: "部门" },
	];

	it("最小流程无阻断问题", () => {
		const issues = validateFlow(baseFlow(), { fields });
		expect(hasBlockingFlowIssue(issues)).toBe(false);
	});

	it("检测环", () => {
		const flow = baseFlow();
		const withCycle: ApprovalFlowConfig = {
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "auto",
					id: "auto_1",
					name: "自动",
					position: { x: 0, y: 0 },
					condition: "amount > 1",
				},
			],
			edges: [
				{ id: "e0", source: "start", target: "approve_1" },
				{ id: "e1", source: "approve_1", target: "auto_1" },
				{ id: "e2", source: "auto_1", target: "approve_1" },
				{ id: "e3", source: "approve_1", target: "end" },
			],
		};
		const issues = validateFlow(withCycle, { fields });
		expect(issues.some((item) => item.code === "cycle")).toBe(true);
	});

	it("检测不可达节点", () => {
		const flow = baseFlow();
		const orphan: ApprovalFlowConfig = {
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "auto",
					id: "auto_orphan",
					name: "孤立",
					position: { x: 0, y: 0 },
					condition: "amount > 1",
				},
				{
					kind: "end",
					id: "end_orphan",
					name: "孤立结束",
					position: { x: 0, y: 0 },
				},
			],
			edges: [
				{ id: "e1", source: "start", target: "approve_1" },
				{ id: "e2", source: "approve_1", target: "end" },
				{ id: "e3", source: "auto_orphan", target: "end_orphan" },
			],
		};
		const issues = validateFlow(orphan, { fields });
		expect(
			issues.filter((item) => item.code === "node_not_reachable").length,
		).toBeGreaterThan(0);
	});

	it("检测可写字段不存在", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			nodes: flow.nodes.map((node) =>
				node.kind === "approve"
					? { ...node, writableFields: ["missing_field"] }
					: node,
			),
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const issues = validateFlow(result.config, { fields });
		expect(issues.some((item) => item.code === "unknown_writable_field")).toBe(
			true,
		);
	});

	it("检测条件引用不存在字段", () => {
		const flow = baseFlow();
		const result = parseApprovalFlow({
			...flow,
			edges: [
				{ id: "e0", source: "start", target: "approve_1" },
				{ id: "e1", source: "approve_1", target: "end", condition: "nope > 1" },
			],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		const issues = validateFlow(result.config, { fields });
		expect(issues.some((item) => item.code === "unknown_condition_field")).toBe(
			true,
		);
	});

	it("并行分支缺少条件时给出提醒", () => {
		const flow = baseFlow();
		const withBranch: ApprovalFlowConfig = {
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "end",
					id: "end_2",
					name: "结束",
					position: { x: 0, y: 0 },
				},
			],
			edges: [
				{ id: "e0", source: "start", target: "approve_1" },
				{
					id: "e1",
					source: "approve_1",
					target: "end",
					condition: "amount > 1",
				},
				{ id: "e2", source: "approve_1", target: "end_2" },
			],
		};
		const issues = validateFlow(withBranch, { fields });
		const warn = issues.find((item) => item.code === "unconditional_branch");
		expect(warn?.severity).toBe("warn");
		expect(hasBlockingFlowIssue(issues)).toBe(false);
	});

	/** 分流 → 两条分支 → 汇合的合法骨架 */
	function gatewayFlow(overrides: Partial<ApprovalFlowConfig> = {}) {
		const flow = baseFlow();
		return {
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "gateway" as const,
					id: "gw_split",
					name: "分流",
					position: { x: 0, y: 0 },
					mode: "parallel" as const,
					direction: "split" as const,
					pairId: "gw",
				},
				{
					kind: "gateway" as const,
					id: "gw_join",
					name: "汇合",
					position: { x: 0, y: 0 },
					mode: "parallel" as const,
					direction: "join" as const,
					pairId: "gw",
				},
				{
					kind: "auto" as const,
					id: "auto_1",
					name: "自动",
					position: { x: 0, y: 0 },
					condition: "amount > 1",
				},
			],
			edges: [
				{ id: "e1", source: "start", target: "gw_split" },
				{ id: "e2", source: "gw_split", target: "approve_1" },
				{ id: "e3", source: "gw_split", target: "auto_1" },
				{ id: "e4", source: "approve_1", target: "gw_join" },
				{ id: "e5", source: "auto_1", target: "gw_join" },
				{ id: "e6", source: "gw_join", target: "end" },
			],
			...overrides,
		};
	}

	it("网关配对缺失时报告形状错误", () => {
		const flow = gatewayFlow();
		const issues = validateFlow(
			{
				...flow,
				// 去掉汇合节点，只剩分流
				nodes: flow.nodes.filter((node) => node.id !== "gw_join"),
				edges: flow.edges.filter(
					(edge) => edge.source !== "gw_join" && edge.target !== "gw_join",
				),
			},
			{ fields },
		);
		expect(issues.some((item) => item.code === "gateway_pair_shape")).toBe(
			true,
		);
	});

	it("分流与汇合模式不一致时报错", () => {
		const flow = gatewayFlow();
		const issues = validateFlow(
			{
				...flow,
				nodes: flow.nodes.map(
					(node): FlowNode =>
						node.kind === "gateway" && node.id === "gw_join"
							? { ...node, mode: "exclusive" }
							: node,
				),
			},
			{ fields },
		);
		expect(issues.some((item) => item.code === "gateway_pair_mode")).toBe(true);
	});

	it("汇合不在分流下游时报错", () => {
		const flow = gatewayFlow();
		const issues = validateFlow(
			{
				...flow,
				// 汇合改由开始节点直连：仍可达，但不在分流的下游
				edges: [
					{ id: "e1", source: "start", target: "gw_split" },
					{ id: "e2", source: "gw_split", target: "approve_1" },
					{ id: "e3", source: "gw_split", target: "auto_1" },
					{ id: "e4", source: "approve_1", target: "end" },
					{ id: "e5", source: "auto_1", target: "end" },
					{ id: "e6", source: "start", target: "gw_join" },
					{ id: "e7", source: "gw_join", target: "end" },
				],
			},
			{ fields },
		);
		expect(
			issues.some((item) => item.code === "gateway_join_unreachable"),
		).toBe(true);
	});

	it("嵌套并行分流被拦下", () => {
		const flow = gatewayFlow();
		const issues = validateFlow(
			{
				...flow,
				nodes: [
					...flow.nodes,
					{
						kind: "gateway" as const,
						id: "gw_inner",
						name: "内层分流",
						position: { x: 0, y: 0 },
						mode: "parallel" as const,
						direction: "split" as const,
						pairId: "gw_inner",
					},
				],
				// 在分流的一条分支里再分流
				edges: [
					...flow.edges.filter((edge) => edge.id !== "e2"),
					{ id: "e7", source: "gw_split", target: "gw_inner" },
					{ id: "e8", source: "gw_inner", target: "approve_1" },
				],
			},
			{ fields },
		);
		expect(issues.some((item) => item.code === "nested_parallel_split")).toBe(
			true,
		);
	});

	it("回退目标不存在 / 类型不对 / 不在上游都被拦下", () => {
		const withReturnTargets = (targets: string[]) =>
			validateFlow(
				{
					...gatewayFlow(),
					nodes: gatewayFlow().nodes.map(
						(node): FlowNode =>
							node.kind === "auto" && node.id === "auto_1"
								? {
										kind: "approve",
										id: node.id,
										name: node.name,
										position: node.position,
										approver: [{ type: "submitter_leader" }],
										mode: "single",
										returnTargets: targets,
									}
								: node,
					),
				},
				{ fields },
			);
		expect(
			withReturnTargets(["missing"]).some(
				(item) => item.code === "return_target_missing",
			),
		).toBe(true);
		expect(
			withReturnTargets(["end"]).some(
				(item) => item.code === "return_target_kind",
			),
		).toBe(true);
		// approve_1 与目标节点在不同分支上，回退后回不到本节点
		expect(
			withReturnTargets(["approve_1"]).some(
				(item) => item.code === "return_target_not_upstream",
			),
		).toBe(true);
	});
});

describe("selectNextEdge", () => {
	const flow = baseFlow();
	const context = { values: { amount: 50 } };

	it("按优先级取第一条命中", () => {
		const withBranch: ApprovalFlowConfig = {
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "approve",
					id: "approve_2",
					name: "财务",
					position: { x: 0, y: 0 },
					approver: [{ type: "submitter_leader" }],
					mode: "single",
				},
			],
			edges: [
				{ id: "e0", source: "start", target: "approve_1" },
				{
					id: "e1",
					source: "approve_1",
					target: "approve_2",
					condition: "amount > 10",
					priority: 10,
				},
				{ id: "e2", source: "approve_1", target: "end", isDefault: true },
				{ id: "e3", source: "approve_2", target: "end", isDefault: true },
			],
		};
		expect(selectNextEdge(withBranch, "approve_1", context)?.target).toBe(
			"approve_2",
		);
	});

	it("条件都不命中时走兜底边", () => {
		const withBranch: ApprovalFlowConfig = {
			...flow,
			edges: [
				{ id: "e0", source: "start", target: "approve_1" },
				{
					id: "e1",
					source: "approve_1",
					target: "end",
					condition: "amount > 100",
				},
				{ id: "e2", source: "approve_1", target: "end", isDefault: true },
			],
		};
		expect(selectNextEdge(withBranch, "approve_1", context)?.id).toBe("e2");
	});

	it("无可用边返回 undefined", () => {
		const noEdge: ApprovalFlowConfig = {
			...flow,
			edges: [
				{ id: "e0", source: "start", target: "approve_1" },
				{
					id: "e1",
					source: "approve_1",
					target: "end",
					condition: "amount > 100",
				},
			],
		};
		expect(selectNextEdge(noEdge, "approve_1", context)).toBeUndefined();
	});
});

describe("decideNodeOutcome", () => {
	it("偶签先到先得：首个通过即通过", () => {
		expect(decideNodeOutcome("or", ["approve"], 3)).toBe("approve");
	});
	it("偶签先到先得：首个驳回即驳回", () => {
		expect(decideNodeOutcome("or", ["reject", "approve"], 3)).toBe("reject");
	});
	it("单人节点无处理时待定", () => {
		expect(decideNodeOutcome("single", [], 1)).toBe("pending");
	});
	it("会签任一驳回即驳回", () => {
		expect(decideNodeOutcome("all", ["approve", "reject"], 3)).toBe("reject");
	});
	it("会签全员通过才通过", () => {
		expect(decideNodeOutcome("all", ["approve", "approve"], 3)).toBe("pending");
		expect(decideNodeOutcome("all", ["approve", "approve", "approve"], 3)).toBe(
			"approve",
		);
	});
	it("驳回后继续：驳回不提前终止，等全员表态后仍判驳回", () => {
		expect(decideNodeOutcome("all", ["reject", "approve"], 3, "continue")).toBe(
			"pending",
		);
		expect(
			decideNodeOutcome("all", ["reject", "approve", "approve"], 3, "continue"),
		).toBe("reject");
		expect(
			decideNodeOutcome(
				"all",
				["approve", "approve", "approve"],
				3,
				"continue",
			),
		).toBe("approve");
	});
	it("多数通过：过半即可提前判定", () => {
		expect(
			decideNodeOutcome("all", ["approve", "approve"], 3, "majority"),
		).toBe("approve");
		expect(decideNodeOutcome("all", ["reject", "reject"], 3, "majority")).toBe(
			"reject",
		);
	});
	it("多数通过：未过半时继续等待，平票驳回", () => {
		expect(decideNodeOutcome("all", ["approve", "reject"], 5, "majority")).toBe(
			"pending",
		);
		expect(decideNodeOutcome("all", ["approve", "reject"], 2, "majority")).toBe(
			"reject",
		);
		expect(
			decideNodeOutcome("all", ["approve", "reject", "approve"], 5, "majority"),
		).toBe("pending");
		expect(
			decideNodeOutcome("all", ["approve", "reject", "approve"], 3, "majority"),
		).toBe("approve");
	});
});

describe("selectNextEdges", () => {
	const gatewayFlow = (mode: "parallel" | "inclusive" | "exclusive") => {
		const flow = baseFlow();
		return {
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "gateway" as const,
					id: "gw_split",
					name: "分流",
					position: { x: 0, y: 0 },
					mode,
					direction: "split" as const,
					pairId: "gw",
				},
			],
			edges: [
				{ id: "e0", source: "start", target: "gw_split" },
				{
					id: "e1",
					source: "gw_split",
					target: "approve_1",
					condition: "amount > 10",
				},
				{ id: "e2", source: "gw_split", target: "end", isDefault: true },
			],
		} satisfies ApprovalFlowConfig;
	};

	it("并行分流扇出全部出边，忽略条件", () => {
		const edges = selectNextEdges(gatewayFlow("parallel"), "gw_split", {
			values: { amount: 1 },
		});
		expect(edges.map((edge) => edge.id)).toEqual(["e1", "e2"]);
	});
	it("包容分流取条件命中的分支，兜底只在都没命中时才生效", () => {
		const edges = selectNextEdges(gatewayFlow("inclusive"), "gw_split", {
			values: { amount: 50 },
		});
		// amount > 10 命中时不再叠加兜底分支，与单边选路语义一致
		expect(edges.map((edge) => edge.id)).toEqual(["e1"]);
		const none = selectNextEdges(gatewayFlow("inclusive"), "gw_split", {
			values: { amount: 5 },
		});
		expect(none.map((edge) => edge.id)).toEqual(["e2"]);
	});

	it("排他分流条件都不命中时才走兜底分支", () => {
		const edges = selectNextEdges(gatewayFlow("exclusive"), "gw_split", {
			values: { amount: 5 },
		});
		expect(edges.map((edge) => edge.id)).toEqual(["e2"]);
	});
	it("排他分流只走首个命中分支", () => {
		const edges = selectNextEdges(gatewayFlow("exclusive"), "gw_split", {
			values: { amount: 50 },
		});
		expect(edges.map((edge) => edge.id)).toEqual(["e1"]);
	});
	it("普通节点最多返回一条边", () => {
		const flow = baseFlow();
		expect(selectNextEdges(flow, "start", { values: {} })).toHaveLength(1);
	});
});

describe("decideJoin", () => {
	it("分支仍在处理时不放行", () => {
		expect(
			decideJoin([
				{ state: "waiting", atJoin: true },
				{ state: "waiting", atJoin: false },
			]).fire,
		).toBe(false);
	});
	it("全部抵达后放行", () => {
		const result = decideJoin([
			{ state: "waiting", atJoin: true },
			{ state: "waiting", atJoin: true },
		]);
		expect(result.fire).toBe(true);
		expect(result.arrived).toBe(2);
	});
	it("死路径不阻塞汇合，并计入被消除的分支数", () => {
		const result = decideJoin([
			{ state: "waiting", atJoin: true },
			{ state: "consumed", atJoin: false },
		]);
		expect(result.fire).toBe(true);
		expect(result.dead).toBe(1);
	});
	it("分支被取消后同样不阻塞", () => {
		expect(
			decideJoin([
				{ state: "waiting", atJoin: true },
				{ state: "cancelled", atJoin: false },
			]).fire,
		).toBe(true);
	});
	it("没有任何令牌抵达时不放行", () => {
		expect(decideJoin([{ state: "consumed", atJoin: false }]).fire).toBe(false);
	});
});

describe("diffFlowValues", () => {
	const fields = [
		{ key: "title", label: "标题" },
		{ key: "amount", label: "金额" },
		{ key: "tags", label: "标签" },
	];

	it("识别新增、修改、清空并跳过未变字段", () => {
		const changes = diffFlowValues(
			fields,
			{ title: "旧标题", amount: 100, tags: ["a"] },
			{ title: "新标题", amount: 100, tags: [] },
		);
		expect(changes).toHaveLength(2);
		expect(changes[0]).toMatchObject({ fieldKey: "title", kind: "changed" });
		expect(changes[1]).toMatchObject({ fieldKey: "tags", kind: "removed" });
	});

	it("原为空时记为新增", () => {
		const changes = diffFlowValues(fields, {}, { amount: 100 });
		expect(changes[0]).toMatchObject({ fieldKey: "amount", kind: "added" });
	});

	it("摘要包含分类计数", () => {
		const changes = diffFlowValues(fields, {}, { title: "a", amount: 2 });
		expect(summarizeFlowChanges(changes)).toBe("2 项变更（2 新增）");
		expect(summarizeFlowChanges([])).toBe("无字段变更");
	});

	it("数组值按顺序比较", () => {
		const changes = diffFlowValues(
			fields,
			{ tags: ["a", "b"] },
			{ tags: ["b", "a"] },
		);
		expect(changes).toHaveLength(1);
	});

	it("值格式化：空值、布尔、数组", () => {
		expect(formatFlowValue(null)).toBe("—");
		expect(formatFlowValue(true)).toBe("是");
		expect(formatFlowValue(["a", "b"])).toBe("a、b");
	});
});

describe("autoLayoutFlow", () => {
	it("按层级横向排布且不改动原对象", () => {
		const flow = baseFlow();
		const levels = flowLevels(flow);
		expect(levels.get("start")).toBe(0);
		expect(levels.get("approve_1")).toBe(1);
		expect(levels.get("end")).toBe(2);

		const laid = autoLayoutFlow(flow);
		const start = laid.nodes.find((node) => node.id === "start");
		const end = laid.nodes.find((node) => node.id === "end");
		expect(start?.position.x).toBeLessThan(end?.position.x ?? 0);
		expect(flow.nodes[0]?.position.x).toBe(80);
	});

	it("汇合节点落在所有并行分支之后（取最长路径）", () => {
		const flow = baseFlow();
		const levels = flowLevels({
			...flow,
			nodes: [
				...flow.nodes,
				{
					kind: "gateway",
					id: "gw_split",
					name: "分流",
					position: { x: 0, y: 0 },
					mode: "parallel",
					direction: "split",
					pairId: "gw",
				},
				{
					kind: "gateway",
					id: "gw_join",
					name: "汇合",
					position: { x: 0, y: 0 },
					mode: "parallel",
					direction: "join",
					pairId: "gw",
				},
			],
			edges: [
				{ id: "e1", source: "start", target: "gw_split" },
				{ id: "e2", source: "gw_split", target: "approve_1" },
				{ id: "e3", source: "gw_split", target: "end" },
				{ id: "e4", source: "approve_1", target: "gw_join" },
				{ id: "e5", source: "end", target: "gw_join" },
			],
		});
		// 短分支 end 的最长路径比 approve_1 长一截，汇合必须排在两者之后
		expect(levels.get("gw_join")).toBeGreaterThan(levels.get("approve_1") ?? 0);
		expect(levels.get("gw_join")).toBeGreaterThan(levels.get("end") ?? 0);
	});

	it("带环流程不挂起：退回最短层级", () => {
		const flow = baseFlow();
		const cyclic: ApprovalFlowConfig = {
			...flow,
			edges: [
				...flow.edges,
				{ id: "e_back", source: "end", target: "approve_1" },
			],
		};
		const levels = flowLevels(cyclic);
		expect(levels.get("approve_1")).toBe(1);
		expect(levels.get("end")).toBe(2);
		expect(autoLayoutFlow(cyclic).nodes).toHaveLength(cyclic.nodes.length);
	});
});
