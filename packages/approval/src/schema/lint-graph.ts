/**
 * 流程校验的图结构与字段层：环检测、可达性、节点连通性与字段引用
 *
 * 这里只回答「图能不能跑通」，网关配对与回退目标等专项规则见 lint-gateway / lint-return。
 */

import { collectFieldRefs, parseExpression } from "@fsdx/lib/expression";
import type {
	ApprovalFlowConfig,
	ApproverRule,
	FlowEdge,
	FlowFieldDescriptor,
	FlowIssue,
	FlowNode,
} from "./flow.types";

/** 条件文本引用的字段 key（解析失败时返回空，语法问题由 zod 层报出） */
function fieldRefsOf(text: string): string[] {
	const parsed = parseExpression(text);
	return parsed.ok ? [...collectFieldRefs(parsed.node)] : [];
}

/** 规则里的字段引用（字段负责人 / 取字段部门的规则） */
function ruleFieldKeyOf(rule: ApproverRule): string | undefined {
	if (rule.type === "field") return rule.fieldKey;
	if (rule.type === "dept_leader") return rule.fieldKey;
	return undefined;
}

/** 收集流程中引用到的字段 key（条件、可写字段、字段负责人规则、升级目标） */
export function collectFlowFieldRefs(config: ApprovalFlowConfig): string[] {
	const keys = new Set<string>();
	for (const edge of config.edges) {
		if (edge.condition) {
			for (const key of fieldRefsOf(edge.condition)) keys.add(key);
		}
	}
	const addRule = (rule: ApproverRule): void => {
		if (rule.condition) {
			for (const key of fieldRefsOf(rule.condition)) keys.add(key);
		}
		const fieldKey = ruleFieldKeyOf(rule);
		if (fieldKey) keys.add(fieldKey);
	};
	for (const node of config.nodes) {
		if (node.kind === "auto" && node.condition) {
			for (const key of fieldRefsOf(node.condition)) keys.add(key);
		}
		if (node.kind === "delay" && node.until) {
			for (const key of fieldRefsOf(node.until)) keys.add(key);
		}
		if (node.kind === "approve") {
			for (const key of node.writableFields ?? []) keys.add(key);
			for (const rule of node.approver) addRule(rule);
			for (const level of node.escalation ?? []) {
				for (const rule of level.target ?? []) addRule(rule);
			}
		}
		if (node.kind === "cc") {
			for (const rule of node.recipients) addRule(rule);
		}
	}
	return [...keys];
}

export function issue(
	code: string,
	message: string,
	severity: FlowIssue["severity"] = "error",
	path?: string,
): FlowIssue {
	return { code, message, severity, path };
}

/** 找出图中的环，返回参与成环的节点 id */
export function findCycleNodeIds(config: ApprovalFlowConfig): string[] {
	const outgoing = new Map<string, string[]>();
	for (const node of config.nodes) outgoing.set(node.id, []);
	for (const edge of config.edges) {
		outgoing.get(edge.source)?.push(edge.target);
	}

	const visiting = new Set<string>();
	const visited = new Set<string>();
	const inCycle = new Set<string>();

	const walk = (id: string, stack: string[]): void => {
		if (visiting.has(id)) {
			// 栈上从首次出现的位置到当前即为环
			const start = stack.indexOf(id);
			for (const item of stack.slice(start)) inCycle.add(item);
			return;
		}
		if (visited.has(id)) return;
		visiting.add(id);
		stack.push(id);
		for (const next of outgoing.get(id) ?? []) walk(next, stack);
		stack.pop();
		visiting.delete(id);
		visited.add(id);
	};

	const start = config.nodes.find((node) => node.kind === "start");
	if (start) walk(start.id, []);
	return [...inCycle];
}

/** 从若干起点出发能到达的节点集合（可指定按入边反向） */
export function reachableFrom(
	config: ApprovalFlowConfig,
	originIds: string[],
	direction: "forward" | "backward",
	excludeIds?: ReadonlySet<string>,
): Set<string> {
	const adjacency = new Map<string, string[]>();
	for (const node of config.nodes) adjacency.set(node.id, []);
	for (const edge of config.edges) {
		if (direction === "forward") {
			adjacency.get(edge.source)?.push(edge.target);
		} else {
			adjacency.get(edge.target)?.push(edge.source);
		}
	}
	const seen = new Set<string>(originIds);
	const queue = [...originIds];
	while (queue.length > 0) {
		const current = queue.shift() as string;
		for (const next of adjacency.get(current) ?? []) {
			if (seen.has(next) || excludeIds?.has(next)) continue;
			seen.add(next);
			queue.push(next);
		}
	}
	return seen;
}

export function nodeLabel(node: FlowNode): string {
	return node.name ?? node.id;
}

export function checkNodeConnectivity(config: ApprovalFlowConfig): FlowIssue[] {
	const issues: FlowIssue[] = [];
	const incoming = new Map<string, FlowEdge[]>();
	const outgoing = new Map<string, FlowEdge[]>();
	for (const node of config.nodes) {
		incoming.set(node.id, []);
		outgoing.set(node.id, []);
	}
	for (const edge of config.edges) {
		incoming.get(edge.target)?.push(edge);
		outgoing.get(edge.source)?.push(edge);
	}

	for (const node of config.nodes) {
		const inEdges = incoming.get(node.id) ?? [];
		const outEdges = outgoing.get(node.id) ?? [];
		if (node.kind === "start" && inEdges.length > 0) {
			issues.push(
				issue(
					"start_has_incoming",
					"开始节点不能有入边",
					"error",
					`nodes.${node.id}`,
				),
			);
		}
		if (node.kind !== "start" && inEdges.length === 0) {
			issues.push(
				issue(
					"node_unreachable",
					`节点「${nodeLabel(node)}」没有任何入边`,
					"error",
					`nodes.${node.id}`,
				),
			);
		}
		if (node.kind === "end" && outEdges.length > 0) {
			issues.push(
				issue(
					"end_has_outgoing",
					"结束节点不能有出边",
					"error",
					`nodes.${node.id}`,
				),
			);
		}
		if (node.kind !== "end" && outEdges.length === 0) {
			issues.push(
				issue(
					"node_dead_end",
					`节点「${nodeLabel(node)}」没有出边，流程无法继续`,
					"error",
					`nodes.${node.id}`,
				),
			);
		}
		// 同一节点的兜底边最多一条，否则走向不确定
		const defaults = outEdges.filter((edge) => edge.isDefault);
		if (defaults.length > 1) {
			issues.push(
				issue(
					"multiple_default_edges",
					`节点「${nodeLabel(node)}」有多条兜底连线`,
					"error",
					`nodes.${node.id}`,
				),
			);
		}
		// 并行分支里出现无条件边会抢在条件/兜底边之前命中，提醒补条件
		if (
			outEdges.length > 1 &&
			outEdges.some((edge) => !edge.condition && !edge.isDefault)
		) {
			issues.push(
				issue(
					"unconditional_branch",
					`节点「${nodeLabel(node)}」存在未配条件的并行分支，会先于兜底边命中`,
					"warn",
					`nodes.${node.id}`,
				),
			);
		}
		if (node.kind === "gateway") {
			if (node.direction === "split" && outEdges.length < 2) {
				issues.push(
					issue(
						"gateway_split_outgoing",
						`分流网关「${nodeLabel(node)}」至少需要两条出边`,
						"error",
						`nodes.${node.id}`,
					),
				);
			}
			if (node.direction === "join" && inEdges.length < 2) {
				issues.push(
					issue(
						"gateway_join_incoming",
						`汇合网关「${nodeLabel(node)}」至少需要两条入边`,
						"error",
						`nodes.${node.id}`,
					),
				);
			}
			if (
				node.direction === "join" &&
				outEdges.length !== 1 &&
				outEdges.length > 0
			) {
				issues.push(
					issue(
						"gateway_join_outgoing",
						`汇合网关「${nodeLabel(node)}」只应有一条出边`,
						"error",
						`nodes.${node.id}`,
					),
				);
			}
			if (
				node.direction === "split" &&
				node.mode !== "parallel" &&
				!outEdges.some((edge) => edge.isDefault || !edge.condition)
			) {
				// 排他/包容分流在「所有条件都不命中」时会没有分支可走，运行期直接抛错
				issues.push(
					issue(
						"split_without_default",
						`网关「${nodeLabel(node)}」需要一条兜底分支（或无条件出边），否则条件全不命中时无法继续`,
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
	if (endIds.length === 0) {
		issues.push(issue("no_end", "流程缺少结束节点", "error", "nodes"));
	}
	return issues;
}

export function checkNodeConfig(
	config: ApprovalFlowConfig,
	fields: ReadonlyMap<string, FlowFieldDescriptor> | undefined,
): FlowIssue[] {
	return config.nodes.flatMap((node) => checkSingleNodeConfig(node, fields));
}

/** 单个节点的配置完整性：按类型分派到各自的校验函数 */
function checkSingleNodeConfig(
	node: FlowNode,
	fields: ReadonlyMap<string, FlowFieldDescriptor> | undefined,
): FlowIssue[] {
	if (node.kind === "approve") return checkApproveNodeConfig(node, fields);
	if (node.kind === "cc") return checkCcNodeConfig(node, fields);
	if (node.kind === "auto" && !node.condition) {
		return [
			issue(
				"auto_without_condition",
				`自动通过节点「${node.name}」缺少进入条件`,
				"warn",
				`nodes.${node.id}.condition`,
			),
		];
	}
	return [];
}

/** 审批节点：模式与规则数量、时限与超时决议、升级链、字段引用 */
function checkApproveNodeConfig(
	node: Extract<FlowNode, { kind: "approve" }>,
	fields: ReadonlyMap<string, FlowFieldDescriptor> | undefined,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	if (node.mode === "all" && node.approver.length === 0) {
		issues.push(
			issue(
				"empty_approver",
				`会签节点「${node.name}」没有审批人规则`,
				"error",
				`nodes.${node.id}.approver`,
			),
		);
	}
	issues.push(...checkApproveModeIssues(node));
	issues.push(...checkEscalationIssues(node));
	if (fields) issues.push(...checkApproveFieldIssues(node, fields));
	return issues;
}

/** 时限 / 超时决议 / 审批模式与驳回策略的一致性 */
function checkApproveModeIssues(
	node: Extract<FlowNode, { kind: "approve" }>,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	if (node.timeoutAction && node.timeoutAction !== "none" && !node.dueHours) {
		issues.push(
			issue(
				"timeout_without_due",
				`节点「${node.name}」配置了超时决议但没有时限`,
				"error",
				`nodes.${node.id}.dueHours`,
			),
		);
	}
	if (node.mode === "or" && node.approver.length === 1) {
		issues.push(
			issue(
				"or_with_single_rule",
				`节点「${node.name}」为或签但只有一条规则，按单人审批处理`,
				"warn",
				`nodes.${node.id}.mode`,
			),
		);
	}
	if (node.mode === "single" && node.approver.length > 1) {
		issues.push(
			issue(
				"single_with_multi_rules",
				`节点「${node.name}」为单人审批但配置了多条规则，解析出多人时会报错；人数不定请改用或签`,
				"warn",
				`nodes.${node.id}.mode`,
			),
		);
	}
	if (node.rejectStrategy === "majority" && node.mode !== "all") {
		issues.push(
			issue(
				"majority_without_all",
				`节点「${node.name}」的多数通过仅在会签模式生效`,
				"warn",
				`nodes.${node.id}.rejectStrategy`,
			),
		);
	}
	return issues;
}

/** 升级链：必须有时限、时长逐级递增、除自动决议外都要指定接收人 */
function checkEscalationIssues(
	node: Extract<FlowNode, { kind: "approve" }>,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	const escalation = node.escalation ?? [];
	if (escalation.length === 0) return issues;
	if (!node.dueHours) {
		issues.push(
			issue(
				"escalation_without_due",
				`节点「${node.name}」配置了超时升级但没有时限`,
				"error",
				`nodes.${node.id}.dueHours`,
			),
		);
	}
	let previous = 0;
	for (const level of escalation) {
		if (level.afterHours <= previous) {
			issues.push(
				issue(
					"escalation_order",
					`节点「${node.name}」的升级时长必须逐级递增`,
					"error",
					`nodes.${node.id}.escalation`,
				),
			);
		}
		previous = level.afterHours;
		if (
			level.action !== "auto_approve" &&
			level.action !== "auto_reject" &&
			!level.target?.length
		) {
			issues.push(
				issue(
					"escalation_without_target",
					`节点「${node.name}」的升级动作「${level.action}」需要指定接收人`,
					"error",
					`nodes.${node.id}.escalation`,
				),
			);
		}
	}
	return issues;
}

/** 可写字段与审批人规则引用的字段必须存在（含升级链接收人） */
function checkApproveFieldIssues(
	node: Extract<FlowNode, { kind: "approve" }>,
	fields: ReadonlyMap<string, FlowFieldDescriptor>,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	for (const key of node.writableFields ?? []) {
		if (!fields.has(key)) {
			issues.push(
				issue(
					"unknown_writable_field",
					`节点「${node.name}」的可写字段「${key}」不存在`,
					"error",
					`nodes.${node.id}.writableFields`,
				),
			);
		}
	}
	const rules = [
		...node.approver,
		...(node.escalation ?? []).flatMap((level) => level.target ?? []),
	];
	for (const rule of rules) {
		const key = ruleFieldKeyOf(rule);
		if (key && !fields.has(key)) {
			issues.push(
				issue(
					"unknown_approver_field",
					`节点「${node.name}」的审批人字段「${key}」不存在`,
					"error",
					`nodes.${node.id}.approver`,
				),
			);
		}
	}
	return issues;
}

/** 抄送节点：必须有抄送人，且规则引用的字段存在 */
function checkCcNodeConfig(
	node: Extract<FlowNode, { kind: "cc" }>,
	fields: ReadonlyMap<string, FlowFieldDescriptor> | undefined,
): FlowIssue[] {
	const issues: FlowIssue[] = [];
	if (node.recipients.length === 0) {
		issues.push(
			issue(
				"cc_without_recipient",
				`抄送节点「${node.name}」没有抄送人`,
				"error",
				`nodes.${node.id}.recipients`,
			),
		);
	}
	if (!fields) return issues;
	for (const rule of node.recipients) {
		const key = ruleFieldKeyOf(rule);
		if (key && !fields.has(key)) {
			issues.push(
				issue(
					"unknown_approver_field",
					`抄送节点「${node.name}」的字段「${key}」不存在`,
					"error",
					`nodes.${node.id}.recipients`,
				),
			);
		}
	}
	return issues;
}

/** 校验表达式引用与条件配置 */
export function checkExpressions(
	config: ApprovalFlowConfig,
	fields: ReadonlyMap<string, FlowFieldDescriptor> | undefined,
): FlowIssue[] {
	if (!fields) return [];
	const issues: FlowIssue[] = [];
	const check = (text: string, path: string, where: string): void => {
		for (const key of fieldRefsOf(text)) {
			if (!fields.has(key)) {
				issues.push(
					issue(
						"unknown_condition_field",
						`${where}引用了不存在的字段「${key}」`,
						"error",
						path,
					),
				);
			}
		}
	};
	for (const edge of config.edges) {
		if (edge.condition)
			check(edge.condition, `edges.${edge.id}.condition`, "连线条件");
	}
	const checkRule = (rule: ApproverRule, path: string, where: string): void => {
		if (rule.condition) check(rule.condition, path, `${where}的审批人条件`);
	};
	for (const node of config.nodes) {
		if (node.kind === "auto" && node.condition) {
			check(
				node.condition,
				`nodes.${node.id}.condition`,
				`节点「${node.name}」`,
			);
		}
		if (node.kind === "delay" && node.until) {
			check(node.until, `nodes.${node.id}.until`, `延时节点「${node.name}」`);
		}
		if (node.kind === "approve") {
			for (const rule of node.approver) {
				checkRule(rule, `nodes.${node.id}.approver`, `节点「${node.name}」`);
			}
			// 升级链的接收人来自另一个面板，path 必须指回 escalation，否则设计器定位跳错分节
			for (const level of node.escalation ?? []) {
				for (const rule of level.target ?? []) {
					checkRule(
						rule,
						`nodes.${node.id}.escalation`,
						`节点「${node.name}」的升级接收人`,
					);
				}
			}
		}
		if (node.kind === "cc") {
			for (const rule of node.recipients) {
				checkRule(
					rule,
					`nodes.${node.id}.recipients`,
					`抄送节点「${node.name}」`,
				);
			}
		}
	}
	return issues;
}
