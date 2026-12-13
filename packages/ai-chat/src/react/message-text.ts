/**
 * 消息正文与思考读取：从 TanStack AI 的 UIMessage 里拼接正文 / 思考 part
 *
 * 视图与领域都只关心可读文本（产物块由领域自行解析），
 * 文本 part 兼容 `content` / `text` 两种字段。
 */

import type { UIMessage } from "@tanstack/ai-react";

/** 从 UIMessage 提取纯文本（正文 part 拼接） */
export function textOfMessage(message: UIMessage): string {
	const parts = (message as { parts?: Array<Record<string, unknown>> }).parts;
	if (!Array.isArray(parts)) return "";
	let text = "";
	for (const part of parts) {
		if (part.type !== "text") continue;
		if (typeof part.content === "string") text += part.content;
		else if (typeof part.text === "string") text += part.text;
	}
	return text;
}

/** 从 UIMessage 提取思考内容（thinking parts），用于持久化与气泡回看 */
export function thinkingOfMessage(message: UIMessage): string {
	const parts = (message as { parts?: Array<Record<string, unknown>> }).parts;
	if (!Array.isArray(parts)) return "";
	let text = "";
	for (const part of parts) {
		if (part.type === "thinking" && typeof part.content === "string") {
			text += part.content;
		}
	}
	return text;
}
