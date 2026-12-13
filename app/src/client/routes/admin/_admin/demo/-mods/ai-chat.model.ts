/**
 * AI 对话调试台的数据模型：演示变更协议、内存会话存储与图片附件转换
 *
 * 演示变更协议故意保持通用（key/label/value 覆盖式），便于验证「先确认 / 自动确认」
 * 两种审批模式；会话存内存，刷新重置，不写业务表。
 */

import type {
	AiChatAttachment,
	AiChatImageInput,
	AiChatMessage,
	AiChatMessageMeta,
	AiChatSessionStore,
	AiChatSessionSummary,
} from "@fsdx/ai-chat/types";
import { z } from "zod";

/** 演示变更操作：按 key 覆盖一条「待变更数据」 */
export const demoOperationSchema = z.object({
	op: z.literal("set"),
	key: z.string().min(1).max(60),
	label: z.string().max(60).optional(),
	value: z.string().max(2000).optional(),
});

export type DemoOperation = z.infer<typeof demoOperationSchema>;

const demoPatchSchema = z.object({
	operations: z.array(demoOperationSchema).min(1).max(50),
});

const PATCH_PATTERN = /```(?:json)?\s*\n([\s\S]*?)```/g;

/** 解析助手回复中的最后一个 JSON 变更块；通过时返回正文与操作 */
export function extractDemoPatch(
	text: string,
):
	| { ok: true; operations: DemoOperation[]; text: string }
	| { ok: false; error: string } {
	const matches = [...text.matchAll(PATCH_PATTERN)];
	const last = matches.at(-1);
	if (!last) return { ok: false, error: "回复中没有 JSON 变更块" };
	let parsed: unknown;
	try {
		parsed = JSON.parse(last[1] ?? "");
	} catch {
		return { ok: false, error: "变更块不是合法 JSON" };
	}
	const result = demoPatchSchema.safeParse(parsed);
	if (!result.success) {
		return {
			ok: false,
			error: result.error.issues[0]?.message ?? "变更格式不合法",
		};
	}
	return {
		ok: true,
		operations: result.data.operations,
		text: text.replace(last[0], "").trim(),
	};
}

/** 正文展示用：去掉变更块 */
export function stripDemoPatch(text: string): string {
	const matches = [...text.matchAll(PATCH_PATTERN)];
	const last = matches.at(-1);
	return last ? text.replace(last[0], "").trim() : text;
}

/** 应用变更（按 key 覆盖） */
export function applyDemoOperations(
	current: Readonly<Record<string, DemoOperation>>,
	operations: readonly DemoOperation[],
): Record<string, DemoOperation> {
	const next = { ...current };
	for (const operation of operations) next[operation.key] = operation;
	return next;
}

/** 演示标题：取首条用户指令截断（与线上会话口径一致） */
function titleOf(messages: readonly AiChatMessage[]): string | null {
	const first = messages.find(
		(message) => message.role === "user" && message.content.trim(),
	);
	if (!first) return null;
	const text = first.content.replace(/\s+/g, " ").trim();
	return text.length > 24 ? `${text.slice(0, 24)}…` : text;
}

interface MemorySession {
	id: string;
	title: string | null;
	updatedAt: string;
	messages: AiChatMessage[];
}

/** 内存会话存储：演示历史 / 切换 / 新建 / 删除，刷新页面即重置 */
export function createMemorySessionStore(): AiChatSessionStore {
	const sessions = new Map<string, MemorySession>();
	let sequence = 0;

	const sorted = (): MemorySession[] =>
		[...sessions.values()].sort((left, right) =>
			right.updatedAt.localeCompare(left.updatedAt),
		);

	const summaryOf = (session: MemorySession): AiChatSessionSummary => ({
		id: session.id,
		title: session.title,
		updatedAt: session.updatedAt,
	});

	return {
		async getLatestSession() {
			const latest = sorted()[0];
			return latest
				? { id: latest.id, messages: latest.messages.map((m) => ({ ...m })) }
				: null;
		},
		async listSessions() {
			return sorted().map(summaryOf);
		},
		async loadSession(sessionId) {
			const session = sessions.get(sessionId);
			return session ? session.messages.map((m) => ({ ...m })) : [];
		},
		async saveSession(messages, sessionId) {
			const id = sessionId ?? `demo-session-${++sequence}`;
			const existing = sessions.get(id);
			sessions.set(id, {
				id,
				title: existing?.title ?? titleOf(messages),
				updatedAt: new Date().toISOString(),
				messages: messages.map((message) => ({ ...message })),
			});
			return { id };
		},
		async deleteSession(sessionId) {
			sessions.delete(sessionId);
		},
	};
}

/** 读取文件存储中的图片并转成发送用附件（data URL） */
export async function fileIdToImageInput(
	fileId: string,
): Promise<AiChatImageInput> {
	const response = await fetch(`/file/r/${fileId}`);
	if (!response.ok) throw new Error("读取图片失败");
	const blob = await response.blob();
	return {
		id: fileId,
		url: `/file/r/${fileId}`,
		mimeType: blob.type || "image/png",
		dataUrl: await blobToDataUrl(blob),
	};
}

function blobToDataUrl(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(new Error("图片转换失败"));
		reader.readAsDataURL(blob);
	});
}

/** 从消息 meta 读出附件（JSON 边界守卫，非法结构回落为空） */
export function readAttachments(
	meta: AiChatMessageMeta | undefined,
): AiChatAttachment[] {
	const value = meta?.attachments;
	if (!Array.isArray(value)) return [];
	const attachments: AiChatAttachment[] = [];
	for (const item of value) {
		if (item === null || typeof item !== "object" || Array.isArray(item)) {
			continue;
		}
		const url = item.url;
		const mimeType = item.mimeType;
		if (typeof url !== "string" || typeof mimeType !== "string") continue;
		attachments.push({
			url,
			mimeType,
			...(typeof item.id === "string" ? { id: item.id } : {}),
			...(typeof item.name === "string" ? { name: item.name } : {}),
		});
	}
	return attachments;
}
