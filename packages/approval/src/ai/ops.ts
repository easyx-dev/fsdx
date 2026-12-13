/**
 * AI 补丁协议：把模型输出转成对流程图的增量操作
 *
 * 与表单引擎同构：补丁要么整条替换流程（set_flow），要么按节点/连线增删改。
 * 应用后仍必须过 zod + lint，模型出错由宿主把问题回灌。
 */

import { z } from "zod";
import {
	approvalFlowConfigSchema,
	flowEdgeSchema,
	flowNodeSchema,
	parseApprovalFlow,
} from "../schema/flow.schema";
import type { ApprovalFlowConfig } from "../schema/flow.types";

/** 补丁操作 */
export const flowOperationSchema = z.discriminatedUnion("op", [
	z.object({ op: z.literal("add_node"), node: flowNodeSchema }),
	z.object({
		op: z.literal("update_node"),
		id: z.string().min(1),
		node: flowNodeSchema,
	}),
	z.object({ op: z.literal("remove_node"), id: z.string().min(1) }),
	// 连线字段直接复用 flowEdgeSchema 的形状，新增边配置项时不会漏改这里
	z.object({ op: z.literal("connect"), ...flowEdgeSchema.shape }),
	z.object({ op: z.literal("disconnect"), id: z.string().min(1) }),
	z.object({ op: z.literal("set_flow"), config: approvalFlowConfigSchema }),
]);

/** 补丁数组 */
export const flowOperationsSchema = z.array(flowOperationSchema).min(1).max(60);

export type FlowOperation = z.infer<typeof flowOperationSchema>;

/** 应用结果 */
export interface FlowApplyResult {
	config: ApprovalFlowConfig;
	errors: string[];
}

/** 删除节点时一并删除其连线 */
function withoutNode(
	config: ApprovalFlowConfig,
	id: string,
): ApprovalFlowConfig {
	return {
		...config,
		nodes: config.nodes.filter((node) => node.id !== id),
		edges: config.edges.filter(
			(edge) => edge.source !== id && edge.target !== id,
		),
	};
}

/** 顺序应用补丁；单条失败只记录错误，不中断后续（便于回灌定位） */
export function applyFlowOperations(
	config: ApprovalFlowConfig,
	operations: readonly FlowOperation[],
): FlowApplyResult {
	let current = config;
	const errors: string[] = [];

	for (const [index, operation] of operations.entries()) {
		const label = `补丁 #${index + 1}（${operation.op}）`;
		if (operation.op === "set_flow") {
			current = { ...operation.config };
			continue;
		}
		if (operation.op === "add_node") {
			if (current.nodes.some((node) => node.id === operation.node.id)) {
				errors.push(`${label}：节点 id 已存在`);
				continue;
			}
			current = { ...current, nodes: [...current.nodes, operation.node] };
			continue;
		}
		if (operation.op === "update_node") {
			if (!current.nodes.some((node) => node.id === operation.id)) {
				errors.push(`${label}：节点不存在`);
				continue;
			}
			if (operation.node.id !== operation.id) {
				errors.push(`${label}：节点 id 与补丁 id 不一致`);
				continue;
			}
			current = {
				...current,
				nodes: current.nodes.map((node) =>
					node.id === operation.id ? operation.node : node,
				),
			};
			continue;
		}
		if (operation.op === "remove_node") {
			if (operation.id === "start") {
				errors.push(`${label}：开始节点不能删除`);
				continue;
			}
			current = withoutNode(current, operation.id);
			continue;
		}
		if (operation.op === "connect") {
			const {
				id,
				source,
				target,
				condition,
				label: edgeLabel,
				priority,
				isDefault,
			} = operation;
			const nodeIds = new Set(current.nodes.map((node) => node.id));
			if (!nodeIds.has(source) || !nodeIds.has(target)) {
				errors.push(`${label}：连线端点不存在`);
				continue;
			}
			if (source === target) {
				errors.push(`${label}：连线不能指向自身`);
				continue;
			}
			if (current.edges.some((edge) => edge.id === id)) {
				errors.push(`${label}：连线 id 已存在`);
				continue;
			}
			const edge = flowEdgeSchema.safeParse({
				id,
				source,
				target,
				condition,
				label: edgeLabel,
				priority,
				isDefault,
			});
			if (!edge.success) {
				errors.push(`${label}：${edge.error.issues[0]?.message ?? "格式错误"}`);
				continue;
			}
			current = { ...current, edges: [...current.edges, edge.data] };
			continue;
		}
		if (operation.op === "disconnect") {
			current = {
				...current,
				edges: current.edges.filter((edge) => edge.id !== operation.id),
			};
		}
	}

	// 应用后做一次结构校验：失败说明补丁本身不可用，交给回灌
	const parsed = parseApprovalFlow(current);
	if (!parsed.ok) {
		return {
			config: current,
			errors: [
				...errors,
				...parsed.issues.map((issue) => `结构校验：${issue.message}`),
			],
		};
	}
	return { config: parsed.config, errors };
}

/** 给模型的协议说明（与 schema 同步维护） */
export function describeFlowOperations(): string {
	return [
		"## 补丁协议",
		"输出一个 ```json 代码块，内含补丁数组，按顺序应用：",
		'- {"op":"set_flow","config":{...}} 整条替换（用于从零生成）',
		'- {"op":"add_node","node":{...}} 新增节点',
		'- {"op":"update_node","id":"节点id","node":{...}} 整节点替换',
		'- {"op":"remove_node","id":"节点id"} 删除节点及其连线',
		'- {"op":"connect","id":"连线id","source":"a","target":"b","condition":"amount > 10000"} 新增连线',
		'- {"op":"disconnect","id":"连线id"} 删除连线',
		'- {"op":"add_node","node":{"kind":"gateway","id":"gw1_split","name":"并行分流","position":{"x":0,"y":0},"direction":"split","mode":"parallel","pairId":"gw1"}} 增加网关；配对汇合节点用相同 pairId',
		"规则：必须有且只有一个 start 节点；非 end 节点必须有出边；不能成环；条件引用主体字段 key；",
		"会签节点 mode=all，或签 mode=or，单人 mode=single；会签可用 rejectStrategy 指定驳回策略；",
		"网关必须成对出现且 pairId 相同，汇合节点要能收齐分流出的各条分支。",
	].join("\n");
}
