/**
 * AI 提示词：流程契约 + 补丁协议 + 当前图摘要
 *
 * 契约由 zod 派生，避免模型凭记忆猜字段；当前图摘要让模型知道已有节点 id。
 */

import { describeApprovalFlowContract } from "../schema/contract";
import {
	APPROVAL_MODES,
	APPROVER_RULE_LABELS,
	FLOW_NODE_KINDS,
	REJECT_STRATEGIES,
} from "../schema/flow.constants";
import type { ApprovalFlowConfig } from "../schema/flow.types";
import { summarizeFlowNodes } from "../schema/lint";
import { describeFlowOperations } from "./ops";

/** 输出纪律：只让模型输出正文 + 一个补丁块 */
const OUTPUT_DISCIPLINE = [
	"## 输出纪律",
	"1. 先用简体中文简短说明改动意图（不超过 3 句）。",
	"2. 然后输出唯一一个 ```json 补丁块，不要输出其他代码块。",
	"3. 不要编造字段 key：条件与字段规则只能引用给定主体字段。",
	"4. 不要删除开始节点，不要制造环。",
].join("\n");

/** 构建系统提示词 */
export function buildApprovalChatSystemPrompt(input: {
	config: ApprovalFlowConfig;
	fields: Array<{ key: string; label: string }>;
	selectedNodeId?: string | null;
}): string {
	const nodes = summarizeFlowNodes(input.config)
		.map(
			(node) =>
				`- ${node.id}（${node.kind}）：${node.name}｜审批人 ${
					node.approverLabels
						.map(
							(type) =>
								APPROVER_RULE_LABELS[
									type as keyof typeof APPROVER_RULE_LABELS
								] ?? type,
						)
						.join("、") || "无"
				}｜模式 ${node.mode ?? "-"}`,
		)
		.join("\n");
	const fields = input.fields
		.map((field) => `- ${field.key}：${field.label}`)
		.join("\n");

	return [
		"你是企业审批流程设计助手。根据用户描述产出或修改审批流程图。",
		"",
		"## 流程结构契约（JSON Schema）",
		describeApprovalFlowContract(),
		"",
		"## 主体可用字段",
		fields || "- （未提供字段，条件请保守使用）",
		"",
		"## 当前流程节点",
		nodes,
		"",
		"## 节点类型与模式",
		`- 节点 kind：${FLOW_NODE_KINDS.join(" / ")}（gateway 并行/包容/排他网关，delay 延时）`,
		`- 审批模式：${APPROVAL_MODES.join(" / ")}（single 单人、or 或签、all 会签）`,
		`- 会签驳回策略 rejectStrategy：${REJECT_STRATEGIES.join(" / ")}（any 任一驳回即终止，continue 驳回后继续收集，majority 多数通过）`,
		`- 审批人规则 type：${Object.keys(APPROVER_RULE_LABELS).join(" / ")}（每条规则可带 condition 条件）`,
		"- 网关必须成对：分流节点与汇合节点的 pairId 相同，且汇合在下游汇合全部分支；",
		"- 审批节点可用 returnTargets 声明允许回退到的上游节点，用 escalation 声明超时升级链。",
		"",
		describeFlowOperations(),
		"",
		OUTPUT_DISCIPLINE,
		input.selectedNodeId
			? `\n当前选中节点：${input.selectedNodeId}（用户指令若未指明目标，优先修改它）`
			: "",
	]
		.filter(Boolean)
		.join("\n");
}

/** 校验失败后的回灌消息 */
export function buildApprovalRepairMessage(issues: string): string {
	return [
		"上一次补丁未通过校验，请修正后重新输出完整补丁块。",
		"问题清单：",
		issues,
		"只输出一个 ```json 补丁块。",
	].join("\n");
}
