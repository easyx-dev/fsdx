/**
 * 审批 AI 对话编排：流式输出正文 + 流程补丁校验回灌
 *
 * 端点无状态：请求带本轮 messages、当前流程图与主体字段清单；
 * 补丁应用后仍要过 zod + 图校验，失败把结构化问题回灌模型重试（≤3 次）。
 */

import { createAiChatStreamResponse } from "@fsdx/ai-chat/server";
import {
	applyFlowOperations,
	buildApprovalChatSystemPrompt,
	buildApprovalRepairMessage,
	extractFlowPatch,
	stripFlowPatch,
} from "@fsdx/approval/ai";
import {
	type ApprovalFlowConfig,
	type FlowFieldDescriptor,
	formatFlowIssuesForAi,
	hasBlockingFlowIssue,
	parseApprovalFlow,
	validateFlow,
} from "@fsdx/approval/schema";
import { streamAiChat } from "#/shared-services/ai/ai.server";

/** 首次 + 2 次修复 */
const MAX_ATTEMPTS = 3;
const REPAIR_NOTICE = "\n\n（校验未通过，正在自动修正）\n\n";

/** 对话消息（精简形态） */
export interface ApprovalAiChatMessagePayload {
	role: "user" | "assistant";
	content: string;
}

export interface ApprovalAiChatInput {
	messages: ApprovalAiChatMessagePayload[];
	/** 画布当前流程（含未保存改动） */
	config: ApprovalFlowConfig;
	/** 选中节点 id */
	selection: readonly string[];
	/** 主体字段清单（条件与可写字段的引用依据） */
	fields: readonly FlowFieldDescriptor[];
}

/** 校验一轮回复：返回回灌文案或 null */
function validateOutput(
	raw: string,
	input: ApprovalAiChatInput,
): string | null {
	const extracted = extractFlowPatch(raw);
	if (extracted.errors.length > 0 && extracted.operations.length === 0) {
		return extracted.errors.join("\n");
	}
	const applied = applyFlowOperations(input.config, extracted.operations);
	if (applied.errors.length > 0) return applied.errors.slice(0, 10).join("\n");

	const parsed = parseApprovalFlow(applied.config);
	if (!parsed.ok) {
		return parsed.issues
			.map((issue) => `- ${issue.path || "根节点"}：${issue.message}`)
			.join("\n");
	}
	const issues = validateFlow(parsed.config, { fields: [...input.fields] });
	return hasBlockingFlowIssue(issues) ? formatFlowIssuesForAi(issues) : null;
}

/** 构建流式响应 */
export function createApprovalAiChatResponse(
	input: ApprovalAiChatInput,
	requestSignal: AbortSignal,
	run: { threadId?: string; runId?: string } = {},
): Response {
	return createAiChatStreamResponse({
		input,
		messages: input.messages,
		requestSignal,
		threadId: run.threadId,
		runId: run.runId,
		sanitizeAssistantText: stripFlowPatch,
		prepare: async (payload) => ({
			systemPrompt: buildApprovalChatSystemPrompt({
				config: payload.config,
				fields: [...payload.fields],
				selectedNodeId: payload.selection[0] ?? null,
			}),
			validate: (raw) => validateOutput(raw, payload),
			buildRepairMessage: (issues) => buildApprovalRepairMessage(issues),
		}),
		runModel: ({ messages, systemPrompt, abortController }) =>
			streamAiChat({
				messages,
				systemPrompts: [systemPrompt],
				modelOptions: { temperature: 0.2 },
				abortController,
			}),
		repairNotice: REPAIR_NOTICE,
		maxAttempts: MAX_ATTEMPTS,
	});
}
