/**
 * @fsdx/ai-chat/server —— 服务端 AI 对话流式响应骨架
 *
 * 线上协议直接采用 TanStack AI 的 AG-UI 事件流：宿主注入 `chat()` 产物，
 * 这里负责校验回灌重试、事件归一（多轮输出合并为同一条助手消息）与 SSE 编码
 * （`toServerSentEventsResponse`），客户端用 `fetchServerSentEvents` 直连即可。
 * 系统提示、产物校验与修复文案由领域通过回调注入；模型调用由宿主注入，
 * 本层不读 env / 不引日志。
 */

import {
	EventType,
	type StreamChunk,
	toServerSentEventsResponse,
} from "@tanstack/ai";
import type { AiChatImageInput } from "../types";

/** 对话消息（发给模型的历史形态） */
export interface AiChatStreamMessage {
	role: "user" | "assistant";
	content: string;
}

/** 注入给模型调用的参数 */
export interface AiChatStreamModelParams {
	messages: AiChatStreamMessage[];
	systemPrompt: string;
	abortController: AbortController;
	/** 本轮图片（data URL），由宿主升格为模型多模态 parts */
	attachments: readonly AiChatImageInput[];
}

/** 领域准备阶段：系统提示 + 本轮校验 + 修复回灌消息 */
export interface AiChatStreamPrepareResult {
	systemPrompt: string;
	/** 校验一轮完整输出：通过返回 null，失败返回可回灌的问题清单 */
	validate: (raw: string) => string | null;
	/** 校验失败后构造回灌的用户消息 */
	buildRepairMessage: (issues: string, raw: string) => string;
}

export interface CreateAiChatStreamResponseOptions<TInput> {
	input: TInput;
	/** 请求侧消息（会被过滤空内容） */
	messages: readonly AiChatStreamMessage[];
	requestSignal: AbortSignal;
	/** 会话 / 运行 id（AG-UI 回显，客户端据此对齐本轮 run） */
	threadId?: string;
	runId?: string;
	/** 领域：组装系统提示与校验器（可访问 DB 等） */
	prepare: (input: TInput) => Promise<AiChatStreamPrepareResult>;
	/** 宿主：发起一次模型流式调用（AG-UI 事件流，如 `chat()` 的产物） */
	runModel: (
		params: AiChatStreamModelParams,
	) => AsyncIterable<StreamChunk> | Promise<AsyncIterable<StreamChunk>>;
	/** 本轮图片（data URL）；与 `runModel` 收到的内容一致 */
	attachments?: readonly AiChatImageInput[];
	/** 发给模型前清洗助手历史文本（如剥离产物块），默认恒等 */
	sanitizeAssistantText?: (text: string) => string;
	/** 校验失败时追加到流里的提示文案（领域约定） */
	repairNotice?: string;
	/** 最多尝试轮次（默认 3：首次 + 2 次修复） */
	maxAttempts?: number;
}

/** AG-UI 请求体（`fetchServerSentEvents` 发出的 `RunAgentInput`）解析结果 */
export interface AiChatStreamRequest {
	messages: AiChatStreamMessage[];
	/** 领域附加字段（客户端 `send` 的 body 合并结果） */
	forwardedProps: Record<string, unknown>;
	/** 本轮图片（从 `forwardedProps.attachments` 提取，data URL） */
	attachments: AiChatImageInput[];
	threadId?: string;
	runId?: string;
}

const DEFAULT_MAX_ATTEMPTS = 3;

const identity = (text: string): string => text;

function newId(): string {
	return globalThis.crypto.randomUUID();
}

/** wire 消息正文：纯文本或内容 parts（文本 part 兼容 `content` / `text` 两种字段） */
function readWireContent(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	let text = "";
	for (const part of content) {
		if (!part || typeof part !== "object") continue;
		const record = part as {
			type?: unknown;
			content?: unknown;
			text?: unknown;
		};
		if (record.type !== "text") continue;
		if (typeof record.content === "string") text += record.content;
		else if (typeof record.text === "string") text += record.text;
	}
	return text;
}

/** 从 `forwardedProps.attachments` 读取图片（非法项直接丢弃） */
function readAttachments(value: unknown): AiChatImageInput[] {
	if (!Array.isArray(value)) return [];
	const attachments: AiChatImageInput[] = [];
	for (const item of value) {
		if (!item || typeof item !== "object") continue;
		const record = item as Partial<AiChatImageInput>;
		if (typeof record.dataUrl !== "string" || !record.dataUrl) continue;
		attachments.push({
			dataUrl: record.dataUrl,
			mimeType:
				typeof record.mimeType === "string" && record.mimeType
					? record.mimeType
					: "image/png",
			...(typeof record.url === "string" ? { url: record.url } : {}),
			...(typeof record.id === "string" ? { id: record.id } : {}),
			...(typeof record.name === "string" ? { name: record.name } : {}),
		});
	}
	return attachments;
}

/**
 * 解析 AG-UI 请求体：提取对话文本、领域附加字段与本轮图片。
 * 返回 null 表示消息结构不可用（调用方据此回 400）。
 */
export function readAiChatStreamRequest(
	body: unknown,
): AiChatStreamRequest | null {
	if (!body || typeof body !== "object") return null;
	const record = body as {
		messages?: unknown;
		forwardedProps?: unknown;
		threadId?: unknown;
		runId?: unknown;
	};
	if (!Array.isArray(record.messages)) return null;

	const messages: AiChatStreamMessage[] = [];
	for (const raw of record.messages) {
		if (!raw || typeof raw !== "object") continue;
		const message = raw as { role?: unknown; content?: unknown };
		if (message.role !== "user" && message.role !== "assistant") continue;
		const content = readWireContent(message.content);
		if (content.trim()) messages.push({ role: message.role, content });
	}

	const forwardedProps =
		record.forwardedProps && typeof record.forwardedProps === "object"
			? (record.forwardedProps as Record<string, unknown>)
			: {};
	return {
		messages,
		forwardedProps,
		attachments: readAttachments(forwardedProps.attachments),
		...(typeof record.threadId === "string"
			? { threadId: record.threadId }
			: {}),
		...(typeof record.runId === "string" ? { runId: record.runId } : {}),
	};
}

/**
 * 把多轮模型输出拼成一条 AG-UI 事件流：
 * 首轮发出 RUN_STARTED，正文/思考增量改写为同一个 messageId（重试的输出接在同一条
 * 助手消息上），结束后补 TEXT_MESSAGE_END 与 RUN_FINISHED；异常发 RUN_ERROR。
 */
async function* createEventStream<TInput>(
	options: CreateAiChatStreamResponseOptions<TInput>,
	abortController: AbortController,
): AsyncGenerator<StreamChunk> {
	const {
		input,
		requestSignal,
		prepare,
		runModel,
		attachments = [],
		repairNotice,
		maxAttempts = DEFAULT_MAX_ATTEMPTS,
	} = options;
	const sanitize = options.sanitizeAssistantText ?? identity;
	const threadId = options.threadId ?? newId();
	const runId = options.runId ?? newId();
	const messageId = newId();
	let textStarted = false;

	if (requestSignal.aborted) return;
	yield { type: EventType.RUN_STARTED, threadId, runId };

	/** 首次正文到达时开启助手消息（重试轮次复用同一 id，接在同一气泡里） */
	function* startText(): Generator<StreamChunk> {
		if (textStarted) return;
		textStarted = true;
		yield {
			type: EventType.TEXT_MESSAGE_START,
			messageId,
			role: "assistant",
		};
	}

	try {
		const prepared = await prepare(input);
		const messages: AiChatStreamMessage[] = options.messages
			.filter((message) => message.content.trim())
			.map((message) => ({
				role: message.role,
				content:
					message.role === "assistant"
						? sanitize(message.content)
						: message.content,
			}));
		if (messages.length === 0) throw new Error("对话消息不能为空");

		let lastIssues = "";
		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			if (requestSignal.aborted) return;
			const streamed = await runModel({
				messages: [...messages],
				systemPrompt: prepared.systemPrompt,
				abortController,
				attachments,
			});

			let raw = "";
			for await (const chunk of streamed) {
				if (requestSignal.aborted) return;
				if (chunk.type === EventType.TEXT_MESSAGE_CONTENT) {
					raw += chunk.delta;
					yield* startText();
					yield {
						type: EventType.TEXT_MESSAGE_CONTENT,
						messageId,
						delta: chunk.delta,
					};
				} else if (chunk.type === EventType.REASONING_MESSAGE_CONTENT) {
					yield* startText();
					yield {
						type: EventType.REASONING_MESSAGE_CONTENT,
						messageId,
						delta: chunk.delta,
					};
				}
			}
			if (requestSignal.aborted) return;

			const failure = prepared.validate(raw);
			if (!failure) {
				lastIssues = "";
				break;
			}

			lastIssues = failure;
			// 失败的那次输出已经流给用户，追加提示后再流修正版本
			if (repairNotice) {
				yield* startText();
				yield {
					type: EventType.TEXT_MESSAGE_CONTENT,
					messageId,
					delta: repairNotice,
				};
			}
			messages.push(
				{ role: "assistant", content: raw },
				{ role: "user", content: prepared.buildRepairMessage(lastIssues, raw) },
			);
		}

		if (lastIssues) {
			throw new Error(
				`AI 输出未通过校验（已尝试 ${maxAttempts} 次）：\n${lastIssues}`,
			);
		}

		if (textStarted) {
			yield { type: EventType.TEXT_MESSAGE_END, messageId };
		}
		yield {
			type: EventType.RUN_FINISHED,
			threadId,
			runId,
			finishReason: "stop",
		};
	} catch (error) {
		if (requestSignal.aborted) return;
		yield {
			type: EventType.RUN_ERROR,
			message: error instanceof Error ? error.message : "AI 对话失败",
		};
	}
}

/** 流读写结束（含客户端断开）后执行清理 */
async function* withCleanup<T>(
	source: AsyncIterable<T>,
	cleanup: () => void,
): AsyncGenerator<T> {
	try {
		yield* source;
	} finally {
		cleanup();
	}
}

/**
 * 构建流式响应：正文增量实时下发；校验失败追加提示并重试；
 * 通过后发 RUN_FINISHED，失败耗尽发 RUN_ERROR（客户端据此显示错误）。
 */
export function createAiChatStreamResponse<TInput>(
	options: CreateAiChatStreamResponseOptions<TInput>,
): Response {
	const abortController = new AbortController();
	const abort = () => abortController.abort();
	if (options.requestSignal.aborted) abortController.abort();
	options.requestSignal.addEventListener("abort", abort);

	return toServerSentEventsResponse(
		withCleanup(createEventStream(options, abortController), () => {
			options.requestSignal.removeEventListener("abort", abort);
		}),
		{
			abortController,
			headers: { "X-Accel-Buffering": "no" },
		},
	);
}
