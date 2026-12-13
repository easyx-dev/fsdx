/**
 * 表单 AI 对话编排：流式输出正文 + 补丁校验回灌
 *
 * 端点保持无状态：请求带本轮 messages 与画布快照，这里负责
 * 组装系统提示、解析补丁并校验；流式转发、重试与 AG-UI/SSE 编码由
 * `@fsdx/ai-chat/server` 的通用骨架承担。校验失败把结构化问题回灌模型
 * 重试（上限 3 次），通过后由客户端显式应用。
 */

import { createAiChatStreamResponse } from "@fsdx/ai-chat/server";
import {
	type AuthoringSelection,
	applyFormOperations,
	buildChatRepairUserMessage,
	buildChatSystemPrompt,
	extractFormPatch,
	stripFormPatch,
} from "@fsdx/form-engine/ai";
import {
	type FormSchema,
	formatIssuesForAi,
	hasBlockingIssue,
	lintFormSchema,
	locateField,
	parseFormSchema,
} from "@fsdx/form-engine/schema";
import { streamAiChat } from "#/shared-services/ai/ai.server";
import { buildAuthoringContext } from "./form-ai.server";
import { buildFormLintOptions } from "./form-lint.server";

/** 上下文回灌上限：首次 + 2 次修复 */
const MAX_ATTEMPTS = 3;

/** 校验失败时追加到流里的提示（前端按同一文案分段展示） */
const REPAIR_NOTICE = "\n\n（校验未通过，正在自动修正）\n\n";

/** 对话消息（OpenAI 兼容的精简形态） */
export interface FormAiChatMessagePayload {
	role: "user" | "assistant";
	content: string;
}

export interface FormAiChatInput {
	messages: FormAiChatMessagePayload[];
	/** 画布当前 DSL（含未保存改动） */
	schema: FormSchema;
	/** 选中字段的 key 路径 */
	selection: readonly string[];
}

/** 路径 → prompt 用的字段摘要（无效路径直接忽略） */
function buildSelection(
	schema: FormSchema,
	paths: readonly string[],
): AuthoringSelection[] {
	return paths.flatMap((path) => {
		const field = locateField(schema, path)?.field;
		return field
			? [{ path, key: field.key, label: field.label, type: field.type }]
			: [];
	});
}

/** 把单次模型输出的校验错误压成可回灌的短清单 */
function collectIssues(
	schema: FormSchema,
	lintOptions: Awaited<ReturnType<typeof buildFormLintOptions>>,
): string | null {
	const parsed = parseFormSchema(schema);
	if (!parsed.ok) {
		return parsed.issues
			.map((issue) => `- ${issue.path || "根节点"}：${issue.message}`)
			.join("\n");
	}
	const issues = lintFormSchema(parsed.schema, lintOptions);
	return hasBlockingIssue(issues) ? formatIssuesForAi(issues) : null;
}

/** 校验一轮完整回复；通过返回 null，否则返回回灌文案 */
function validateOutput(
	raw: string,
	input: FormAiChatInput,
	lintOptions: Awaited<ReturnType<typeof buildFormLintOptions>>,
): string | null {
	const extracted = extractFormPatch(raw);
	if (!extracted.ok) return extracted.error;

	const applied = applyFormOperations(input.schema, extracted.operations);
	if (applied.errors.length > 0) return applied.errors.join("\n");
	return collectIssues(applied.schema, lintOptions);
}

/**
 * 构建流式响应：正文增量实时下发；校验失败时追加提示并重试；
 * 通过后发 RUN_FINISHED，失败耗尽发 RUN_ERROR（客户端据此显示错误）。
 */
export function createFormAiChatResponse(
	input: FormAiChatInput,
	requestSignal: AbortSignal,
	run: { threadId?: string; runId?: string } = {},
): Response {
	return createAiChatStreamResponse({
		input,
		messages: input.messages,
		requestSignal,
		threadId: run.threadId,
		runId: run.runId,
		// 助手历史里的补丁块不参与模型上下文（持久化原文仍保留给 UI 解析）
		sanitizeAssistantText: stripFormPatch,
		prepare: async (payload) => {
			const context = await buildAuthoringContext();
			const lintOptions = await buildFormLintOptions();
			const systemPrompt = buildChatSystemPrompt(context, {
				schema: payload.schema,
				selection: buildSelection(payload.schema, payload.selection),
			});
			return {
				systemPrompt,
				validate: (raw) => validateOutput(raw, payload, lintOptions),
				buildRepairMessage: (issues, raw) =>
					buildChatRepairUserMessage(issues, raw),
			};
		},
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
