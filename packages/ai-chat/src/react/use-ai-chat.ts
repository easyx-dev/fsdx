/**
 * 通用 AI 对话控制器：复用 `@tanstack/ai-react` 的 useChat
 *
 * 负责与宿主无关的三件事：多会话（最近会话恢复 / 历史切换 / 新建 / 删除）、
 * 每轮结束后的整份持久化、消息领域元数据（meta）的读写。
 * 传输由 `@tanstack/ai` 的 `fetchServerSentEvents` 承担（AG-UI 协议）；
 * 领域快照与本轮图片经请求体 `forwardedProps` 透传，历史清洗在服务端完成。
 */

import {
	fetchServerSentEvents,
	type UIMessage,
	useChat,
} from "@tanstack/ai-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
	AiChatImageInput,
	AiChatJsonValue,
	AiChatMessage,
	AiChatMessageMeta,
	AiChatSessionStore,
	AiChatSessionSummary,
} from "../types";
import { textOfMessage, thinkingOfMessage } from "./message-text";

/** 单条消息的领域元数据（如补丁处置状态），随会话持久化 */
export type { AiChatMessageMeta };

/** 发送选项：本轮随消息携带的图片（升格为多模态 parts，并写入消息 meta 供回看） */
export interface AiChatSendOptions {
	attachments?: readonly AiChatImageInput[];
}

/** 宿主注入的 AI 对话配置（端点、会话存取、领域快照） */
export interface AiChatConfig extends AiChatSessionStore {
	/** 是否可用（无权或只读时整个面板置灰） */
	canUse: boolean;
	/** 流式端点（如 /api/form-engine/ai-chat） */
	endpoint: string;
	/** 主体 id（如表单 id）：变化时重载当前会话与历史列表 */
	scopeId: string;
	/** 每轮发送时附加到请求体的领域快照（合并进 AG-UI `forwardedProps`） */
	buildRequestExtras?: () => Record<string, unknown> | undefined;
	/** 系统提示；随请求体透传，由服务端端点消费（为空则不传） */
	systemPrompt?: string;
	/** 每轮助手回复完成（非流式）时回调；领域据此做自动应用等副作用 */
	onAssistantFinished?: (message: UIMessage) => void;
}

export interface AiChatController {
	canUse: boolean;
	messages: UIMessage[];
	isLoading: boolean;
	error?: string;
	/** 历史加载中（用于空态/占位判断） */
	hydrating: boolean;
	/** 历史会话列表（按更新时间倒序） */
	sessions: readonly AiChatSessionSummary[];
	/** 当前会话 id；null 表示尚未落库的新会话 */
	currentSessionId: string | null;
	sessionsLoading: boolean;
	/** 每条消息的领域元数据（与持久化记录的 meta 一致） */
	messageMeta: Record<string, AiChatMessageMeta | undefined>;
	send: (instruction: string, options?: AiChatSendOptions) => void;
	stop: () => void;
	/** 更新消息元数据（会触发持久化） */
	updateMessageMeta: (
		messageId: string,
		meta: AiChatMessageMeta | undefined,
	) => void;
	/** 重新拉取历史会话列表（打开历史列表时调用） */
	refreshSessions: () => Promise<void>;
	/** 保留当前对话并开始一份新的空会话 */
	startNewSession: () => Promise<void>;
	/** 切换到指定历史会话（先落库当前对话） */
	selectSession: (sessionId: string) => Promise<void>;
	/** 删除指定会话；删除当前会话后回到新建态 */
	deleteSession: (sessionId: string) => Promise<void>;
	/** 某条助手消息对应的用户指令（上一条 user 文本） */
	instructionOf: (messageId: string) => string | undefined;
}

/** 持久化记录 → useChat 消息（思考内容经 `meta.thinking` 还原为 thinking part） */
function toUiMessages(history: readonly AiChatMessage[]): UIMessage[] {
	return history
		.filter(
			(message) => message.role === "user" || message.role === "assistant",
		)
		.map((message) => {
			const thinking =
				typeof message.meta?.thinking === "string" ? message.meta.thinking : "";
			return {
				id: message.id,
				role: message.role,
				parts: [
					...(thinking ? [{ type: "thinking", content: thinking }] : []),
					{ type: "text", content: message.content },
				],
			} as UIMessage;
		});
}

/** 图片输入 → 持久化附件（去掉 base64，保留展示地址） */
function toAttachments(images: readonly AiChatImageInput[]): AiChatJsonValue[] {
	return images.map((image) => ({
		...(image.id ? { id: image.id } : {}),
		url: image.url ?? image.dataUrl,
		...(image.name ? { name: image.name } : {}),
		mimeType: image.mimeType,
	}));
}

/** useChat 消息 → 持久化记录（正文保留产物块；思考内容存 meta；本轮图片挂到最后一条用户消息） */
function toRecords(
	messages: readonly UIMessage[],
	meta: Readonly<Record<string, AiChatMessageMeta | undefined>>,
	attachments: readonly AiChatImageInput[] = [],
): AiChatMessage[] {
	const records: AiChatMessage[] = [];
	let lastUserIndex = -1;
	for (const message of messages) {
		if (message.role !== "user" && message.role !== "assistant") continue;
		if (message.role === "user") lastUserIndex = records.length;
		const extra: AiChatMessageMeta = { ...(meta[message.id] ?? {}) };
		const thinking =
			message.role === "assistant" ? thinkingOfMessage(message) : "";
		if (thinking) extra.thinking = thinking;
		records.push({
			id: message.id,
			role: message.role,
			content: textOfMessage(message),
			...(Object.keys(extra).length > 0 ? { meta: extra } : {}),
		});
	}
	if (attachments.length > 0 && lastUserIndex >= 0) {
		const target = records[lastUserIndex];
		target.meta = {
			...(target.meta ?? {}),
			attachments: toAttachments(attachments),
		};
	}
	return records;
}

/** 持久化记录 → 消息元数据表 */
function metaOf(
	messages: readonly AiChatMessage[],
): Record<string, AiChatMessageMeta | undefined> {
	const meta: Record<string, AiChatMessageMeta | undefined> = {};
	for (const message of messages) {
		if (message.meta) meta[message.id] = message.meta;
	}
	return meta;
}

export function useAiChat(config: AiChatConfig | undefined): AiChatController {
	const configRef = useRef(config);
	configRef.current = config;

	const endpointRef = useRef(config?.endpoint ?? "");
	endpointRef.current = config?.endpoint ?? "";
	/** 本轮待发送的图片附件（随下一次请求体发出，发送后清空） */
	const pendingAttachmentsRef = useRef<readonly AiChatImageInput[]>([]);
	// 连接适配器由 @tanstack/ai 提供：请求体在每轮 connect 时求值，领域快照始终是当前值
	const connection = useMemo(
		() =>
			fetchServerSentEvents(
				() => endpointRef.current,
				() => {
					const extras = configRef.current?.buildRequestExtras?.() ?? {};
					const systemPrompt = configRef.current?.systemPrompt?.trim();
					const attachments = pendingAttachmentsRef.current;
					return {
						body: {
							...extras,
							...(systemPrompt ? { systemPrompt } : {}),
							...(attachments.length > 0 ? { attachments } : {}),
						},
					};
				},
			),
		[],
	);

	const [messageMeta, setMessageMeta] = useState<
		Record<string, AiChatMessageMeta | undefined>
	>({});
	const metaRef = useRef(messageMeta);
	metaRef.current = messageMeta;

	const [sessions, setSessions] = useState<readonly AiChatSessionSummary[]>([]);
	const [sessionsLoading, setSessionsLoading] = useState(false);
	const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
	const sessionIdRef = useRef<string | null>(null);
	const [dirty, setDirty] = useState(false);
	const dirtyRef = useRef(false);
	dirtyRef.current = dirty;
	const [hydrating, setHydrating] = useState(false);
	const loadedRef = useRef<string | null>(null);
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const chat = useChat({
		connection,
		onFinish: () => {
			dirtyRef.current = true;
			setDirty(true);
		},
		onError: () => {
			dirtyRef.current = true;
			setDirty(true);
		},
	});
	const messagesRef = useRef(chat.messages);
	messagesRef.current = chat.messages;
	/** 已通知过 onAssistantFinished 的消息 id，避免重渲染重复触发 */
	const notifiedRef = useRef<string | null>(null);

	const setSessionId = useCallback((id: string | null) => {
		sessionIdRef.current = id;
		setCurrentSessionId(id);
	}, []);

	const refreshSessions = useCallback(async () => {
		const store = configRef.current;
		if (!store) return;
		setSessionsLoading(true);
		try {
			setSessions(await store.listSessions());
		} catch {
			// 列表加载失败不阻断对话
		} finally {
			setSessionsLoading(false);
		}
	}, []);

	// 历史加载只随主体切换发生；回调走 ref，避免宿主每次渲染都重建会话
	useEffect(() => {
		const scopeId = config?.scopeId;
		if (!scopeId || loadedRef.current === scopeId) return;
		loadedRef.current = scopeId;
		setSessionId(null);
		setMessageMeta({});
		pendingAttachmentsRef.current = [];
		notifiedRef.current = null;
		chat.clear();
		setHydrating(true);
		// 列表与最近会话并行加载；列表失败不阻断对话（refreshSessions 内部已兜底）
		void refreshSessions();
		void (async () => {
			try {
				const latest = await configRef.current?.getLatestSession();
				if (!latest) return;
				chat.setMessages(toUiMessages(latest.messages));
				setMessageMeta(metaOf(latest.messages));
				setSessionId(latest.id);
			} catch {
				// 历史加载失败不阻断对话，空态继续可用
			} finally {
				setHydrating(false);
			}
		})();
	}, [chat, config?.scopeId, refreshSessions, setSessionId]);

	/** 立即整份落库当前对话；返回会话 id（空对话返回 null） */
	const persist = useCallback(async (): Promise<string | null> => {
		const store = configRef.current;
		if (!store) return null;
		const records = toRecords(
			messagesRef.current,
			metaRef.current,
			pendingAttachmentsRef.current,
		);
		if (records.length === 0) return null;
		setDirty(false);
		const attachments = pendingAttachmentsRef.current;
		pendingAttachmentsRef.current = [];
		try {
			const { id } = await store.saveSession(records, sessionIdRef.current);
			if (sessionIdRef.current === null) {
				setSessionId(id);
				// 新会话首次落库后刷新列表，让其出现在历史里
				void refreshSessions();
			}
			return id;
		} catch {
			// 保存失败保留附件，下次重试仍可写入
			pendingAttachmentsRef.current = attachments;
			return null;
		}
	}, [refreshSessions, setSessionId]);

	// 本轮附件同步到用户消息元数据，气泡可立即回看（持久化时同样带上）。
	// messages 只作为「消息已更新」的触发源，读取走 messagesRef。
	// biome-ignore lint/correctness/useExhaustiveDependencies: messages 仅作为触发源
	useEffect(() => {
		const attachments = pendingAttachmentsRef.current;
		if (attachments.length === 0) return;
		const last = messagesRef.current.at(-1);
		if (last?.role !== "user" || metaRef.current[last.id]?.attachments) return;
		setMessageMeta((previous) => ({
			...previous,
			[last.id]: {
				...(previous[last.id] ?? {}),
				attachments: toAttachments(attachments),
			},
		}));
	}, [chat.messages]);

	// 助手一轮回复完成（非流式）后通知宿主做领域副作用（如自动应用变更）。
	// messages 只作为「消息已更新」的触发源，读取走 messagesRef。
	// biome-ignore lint/correctness/useExhaustiveDependencies: messages/dirty 仅作为触发源，读取走 ref
	useEffect(() => {
		if (chat.isLoading || !dirtyRef.current) return;
		const last = messagesRef.current.at(-1);
		if (last?.role !== "assistant" || last.id === notifiedRef.current) {
			return;
		}
		notifiedRef.current = last.id;
		configRef.current?.onAssistantFinished?.(last);
	}, [chat.messages, chat.isLoading, dirty]);

	/** 取消防抖并立即落库（切换/新建会话前调用） */
	const flush = useCallback(async () => {
		if (timerRef.current) {
			clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		if (!dirtyRef.current) return;
		await persist();
	}, [persist]);

	// 一轮结束（或元数据变化）后整份落库；流式中途不写，避免半截消息。
	// 延迟一小段时间合并 onFinish 与随后的 messages 更新，防止把「只有用户消息」写进历史。
	// biome-ignore lint/correctness/useExhaustiveDependencies: messages 只作为「消息已更新」的触发源，落库读取 messagesRef
	useEffect(() => {
		if (!dirty || chat.isLoading) return;
		const timer = setTimeout(() => {
			void persist();
		}, 150);
		timerRef.current = timer;
		return () => {
			clearTimeout(timer);
			if (timerRef.current === timer) timerRef.current = null;
		};
	}, [chat.isLoading, chat.messages, dirty, persist]);

	const send = useCallback(
		(instruction: string, options?: AiChatSendOptions) => {
			const text = instruction.trim();
			if (!text || !configRef.current?.canUse) return;
			const attachments = (options?.attachments ?? []).filter(
				(image) => image.dataUrl,
			);
			pendingAttachmentsRef.current = attachments;
			void chat.sendMessage(text).catch(() => {
				// 错误已进入 chat.error
			});
		},
		[chat],
	);

	const stop = useCallback(() => {
		chat.stop();
	}, [chat]);

	const updateMessageMeta = useCallback(
		(messageId: string, meta: AiChatMessageMeta | undefined) => {
			setMessageMeta((previous) => ({ ...previous, [messageId]: meta }));
			setDirty(true);
		},
		[],
	);

	const instructionOf = useCallback(
		(messageId: string): string | undefined => {
			const index = chat.messages.findIndex(
				(message) => message.id === messageId,
			);
			if (index < 0) return undefined;
			for (let cursor = index - 1; cursor >= 0; cursor--) {
				const message = chat.messages[cursor];
				if (message.role === "user") return textOfMessage(message);
			}
			return undefined;
		},
		[chat.messages],
	);

	const startNewSession = useCallback(async () => {
		if (chat.isLoading) return;
		await flush();
		pendingAttachmentsRef.current = [];
		notifiedRef.current = null;
		chat.clear();
		setMessageMeta({});
		setSessionId(null);
	}, [chat, flush, setSessionId]);

	const selectSession = useCallback(
		async (sessionId: string) => {
			if (chat.isLoading || sessionId === sessionIdRef.current) return;
			const store = configRef.current;
			if (!store) return;
			await flush();
			pendingAttachmentsRef.current = [];
			notifiedRef.current = null;
			setHydrating(true);
			try {
				const history = await store.loadSession(sessionId);
				chat.setMessages(toUiMessages(history));
				setMessageMeta(metaOf(history));
				setSessionId(sessionId);
			} catch {
				// 加载失败保留当前对话
			} finally {
				setHydrating(false);
			}
		},
		[chat, flush, setSessionId],
	);

	const deleteSession = useCallback(
		async (sessionId: string) => {
			if (chat.isLoading) return;
			const store = configRef.current;
			if (!store) return;
			try {
				await store.deleteSession(sessionId);
			} catch {
				// 删除失败保持当前对话与列表不变，交由宿主下次操作重试
				return;
			}
			if (sessionIdRef.current === sessionId) {
				pendingAttachmentsRef.current = [];
				notifiedRef.current = null;
				chat.clear();
				setMessageMeta({});
				setSessionId(null);
			}
			void refreshSessions();
		},
		[chat, refreshSessions, setSessionId],
	);

	return {
		canUse: Boolean(config?.canUse),
		messages: chat.messages,
		isLoading: chat.isLoading,
		error: chat.error?.message,
		hydrating,
		sessions,
		currentSessionId,
		sessionsLoading,
		messageMeta,
		send,
		stop,
		updateMessageMeta,
		refreshSessions,
		startNewSession,
		selectSession,
		deleteSession,
		instructionOf,
	};
}
