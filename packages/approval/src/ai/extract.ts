/**
 * 从模型回复中提取补丁：围栏 json 块 → 最后一个完整对象
 *
 * 流式回复可能夹带说明文字与坏块，这里只取最后一个能解析的补丁块，
 * 并把补丁块从正文中剥离（面板只展示自然语言部分）。
 */

import { type FlowOperation, flowOperationsSchema } from "./ops";

const JSON_BLOCK = /```json\s*([\s\S]*?)```/gi;

/** 解析结果 */
export interface FlowPatchExtraction {
	operations: FlowOperation[];
	/** 解析失败的块错误（面板可提示重试） */
	errors: string[];
	/** 剥离补丁后的正文 */
	text: string;
}

/** 尝试把一个 JSON 文本解析成补丁数组；兼容「单个对象」写法 */
function parsePayload(raw: string): FlowOperation[] | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	let value: unknown;
	try {
		value = JSON.parse(trimmed);
	} catch {
		return null;
	}
	const candidate = Array.isArray(value)
		? value
		: typeof value === "object" && value !== null && "op" in value
			? [value]
			: typeof value === "object" && value !== null && "operations" in value
				? (value as { operations: unknown }).operations
				: null;
	if (!candidate) return null;
	const parsed = flowOperationsSchema.safeParse(candidate);
	return parsed.success ? parsed.data : null;
}

/** 提取补丁：取最后一个合法块 */
export function extractFlowPatch(input: string): FlowPatchExtraction {
	const errors: string[] = [];
	let operations: FlowOperation[] = [];
	let text = input;

	const blocks = [...input.matchAll(JSON_BLOCK)];
	for (const [index, match] of blocks.entries()) {
		const payload = match[1] ?? "";
		const parsed = parsePayload(payload);
		if (parsed) {
			operations = parsed;
			// 只剥离最后一个合法块，其余保留在正文里以便排查
			if (index === blocks.length - 1) {
				text = input.replace(match[0], "");
			}
			continue;
		}
		errors.push(`第 ${index + 1} 个 JSON 块无法解析为流程补丁`);
	}

	return { operations, errors, text: text.trim() };
}

/** 只剥离补丁块，返回自然语言正文 */
export function stripFlowPatch(input: string): string {
	return input.replace(JSON_BLOCK, "").trim();
}
