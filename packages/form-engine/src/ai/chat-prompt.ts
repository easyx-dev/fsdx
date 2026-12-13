/**
 * 对话回复的补丁提取
 *
 * 约定模型在正文之后输出一个 ```json 围栏，内容为 `{ "operations": [...] }`。
 * 修正重试时同一条助手消息里可能出现多个补丁块（前几个结构不合法、最后一块才通过），
 * 因此这里容忍坏块、取最后一个**合法**补丁，并把所有补丁块从正文中剥离。
 */

import { extractJsonObject } from "./extract";
import { type FormOperation, formOperationsSchema } from "./ops";

export type ExtractFormPatchResult =
	| { ok: true; operations: FormOperation[]; text: string }
	| { ok: false; error: string };

interface PatchCandidate {
	/** 在原文中的起止下标（含围栏） */
	start: number;
	end: number;
	operations: FormOperation[];
}

/** 单个围栏的解析结果：合法操作 / 结构错误 / 不是补丁 */
type ParsedPatch =
	| { kind: "patch"; operations: FormOperation[] }
	| { kind: "invalid"; error: string }
	| { kind: "none" };

const FENCE_PATTERN = /```([^\n`]*)\n([\s\S]*?)```/g;

/** 判断围栏语言是否可能是补丁块 */
function isPatchLanguage(language: string): boolean {
	const normalized = language.trim().toLowerCase();
	return (
		normalized === "" || normalized === "json" || normalized === "form-patch"
	);
}

/** 尝试把围栏内容解析为补丁 */
function parsePatchBody(body: string): ParsedPatch {
	const extracted = extractJsonObject(body);
	if (!extracted.ok) {
		return body.includes('"operations"')
			? { kind: "invalid", error: extracted.error }
			: { kind: "none" };
	}
	const record = extracted.value;
	if (!record || typeof record !== "object") return { kind: "none" };
	const operations = (record as { operations?: unknown }).operations;
	if (!Array.isArray(operations)) return { kind: "none" };
	const parsed = formOperationsSchema.safeParse(operations);
	if (!parsed.success) {
		return {
			kind: "invalid",
			error: `补丁结构不合法：${parsed.error.issues
				.map(
					(issue) => `${issue.path.join(".") || "operations"} ${issue.message}`,
				)
				.join("；")}`,
		};
	}
	return { kind: "patch", operations: parsed.data };
}

interface CollectedPatches {
	patches: PatchCandidate[];
	/** 结构错误：没有合法补丁时用于回显/回灌 */
	errors: string[];
}

/** 扫描全部围栏：坏块只记录错误，不中断后续合法补丁的识别 */
function collectPatches(text: string): CollectedPatches {
	const patches: PatchCandidate[] = [];
	const errors: string[] = [];
	for (const match of text.matchAll(FENCE_PATTERN)) {
		const language = match[1] ?? "";
		if (!isPatchLanguage(language)) continue;
		const parsed = parsePatchBody(match[2] ?? "");
		if (parsed.kind === "patch") {
			const start = match.index ?? 0;
			patches.push({
				start,
				end: start + match[0].length,
				operations: parsed.operations,
			});
		} else if (parsed.kind === "invalid") {
			errors.push(parsed.error);
		}
	}
	return { patches, errors };
}

/** 去掉完整围栏后仍残留 ```：说明有未闭合的代码块（多为流被截断） */
function hasUnclosedFence(text: string): boolean {
	return /```/.test(text.replace(FENCE_PATTERN, ""));
}

/**
 * 提取最后一个合法补丁并从正文中剥离
 * 无合法补丁时：有结构错误则报最后一个错误；否则按纯问答处理。
 */
export function extractFormPatch(text: string): ExtractFormPatchResult {
	const { patches, errors } = collectPatches(text);
	if (patches.length === 0) {
		if (errors.length > 0) {
			return { ok: false, error: errors.at(-1) ?? "补丁结构不合法" };
		}
		if (hasUnclosedFence(text)) {
			return {
				ok: false,
				error: "补丁块未闭合（可能被截断），请重新输出完整补丁",
			};
		}
	}
	return {
		ok: true,
		operations: patches.at(-1)?.operations ?? [],
		text: stripFormPatch(text),
	};
}

/** 补丁块的判定：语言匹配且内容是 `{ operations: [...] }`（含结构不合法的情况） */
function isPatchFence(language: string, body: string): boolean {
	if (!isPatchLanguage(language)) return false;
	return body.includes('"operations"') || parsePatchBody(body).kind === "patch";
}

/** 去掉正文中的所有补丁围栏（含修正过程中的坏块），保留其它代码块 */
export function stripFormPatch(text: string): string {
	let result = "";
	let cursor = 0;
	for (const match of text.matchAll(FENCE_PATTERN)) {
		const language = match[1] ?? "";
		if (!isPatchFence(language, match[2] ?? "")) continue;
		const start = match.index ?? 0;
		result += text.slice(cursor, start);
		cursor = start + match[0].length;
	}
	result += text.slice(cursor);

	// 未闭合代码块：内容不完整，展示时直接截断
	const opener = result.indexOf("```");
	if (opener >= 0 && result.indexOf("```", opener + 3) < 0) {
		result = result.slice(0, opener);
	}
	return result.trim();
}
