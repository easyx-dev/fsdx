/**
 * 字段变更对比：审批前后 / 逐步审批记录的共用口径
 *
 * 只做纯计算，值的展示格式由调用方传入 formatter（主体适配器提供），
 * 保证表单、新闻、外部主体在不同页面上呈现一致。
 */

import type { FlowFieldDescriptor } from "./flow.types";

/** 变更类型：新增（原为空）/ 清空（现为空）/ 修改（两侧都有） */
export type FlowChangeKind = "added" | "removed" | "changed";

/** 单个字段的变更 */
export interface FlowFieldChange {
	readonly fieldKey: string;
	readonly label: string;
	readonly kind: FlowChangeKind;
	readonly before: unknown;
	readonly after: unknown;
}

/** 空值判定：null / undefined / 空串 / 空数组 / 空对象 视为「未填」 */
export function isBlankValue(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === "string") return value.trim() === "";
	if (Array.isArray(value)) return value.length === 0;
	if (typeof value === "object") return Object.keys(value).length === 0;
	return false;
}

/** 稳定比较：数组顺序敏感，对象键顺序无关 */
export function stableValueKey(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (Array.isArray(value)) {
		return `[${value.map(stableValueKey).join(",")}]`;
	}
	if (typeof value === "object") {
		const record = value as Record<string, unknown>;
		return `{${Object.keys(record)
			.sort()
			.map((key) => `${key}:${stableValueKey(record[key])}`)
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

/** 值是否相等（按稳定序列化比较） */
export function sameValue(a: unknown, b: unknown): boolean {
	return stableValueKey(a) === stableValueKey(b);
}

/**
 * 对比两次快照，返回字段级变更清单
 *
 * fields 决定字段顺序与展示标签；未在 fields 中声明的字段不参与对比
 * （主体未暴露的字段不应出现在审批页）。
 */
export function diffFlowValues(
	fields: readonly FlowFieldDescriptor[],
	before: Readonly<Record<string, unknown>>,
	after: Readonly<Record<string, unknown>>,
): FlowFieldChange[] {
	const changes: FlowFieldChange[] = [];
	for (const field of fields) {
		const prev = before[field.key];
		const next = after[field.key];
		if (sameValue(prev, next)) continue;
		const prevBlank = isBlankValue(prev);
		const nextBlank = isBlankValue(next);
		let kind: FlowChangeKind = "changed";
		if (prevBlank && !nextBlank) kind = "added";
		else if (!prevBlank && nextBlank) kind = "removed";
		changes.push({
			fieldKey: field.key,
			label: field.label,
			kind,
			before: prev ?? null,
			after: next ?? null,
		});
	}
	return changes;
}

/** 单值展示：数组用顿号连接，布尔中文，其余转字符串 */
export function formatFlowValue(
	value: unknown,
	formatter?: (value: unknown) => string,
): string {
	if (formatter) return formatter(value);
	if (value === null || value === undefined) return "—";
	if (typeof value === "boolean") return value ? "是" : "否";
	if (Array.isArray(value)) {
		if (value.length === 0) return "—";
		return value.map((item) => formatFlowValue(item)).join("、");
	}
	if (typeof value === "object") return JSON.stringify(value);
	const text = String(value);
	return text.trim() === "" ? "—" : text;
}

/** 变更摘要，如「3 项变更（1 新增、2 修改）」 */
export function summarizeFlowChanges(
	changes: readonly FlowFieldChange[],
): string {
	if (changes.length === 0) return "无字段变更";
	const added = changes.filter((item) => item.kind === "added").length;
	const removed = changes.filter((item) => item.kind === "removed").length;
	const changed = changes.filter((item) => item.kind === "changed").length;
	const parts: string[] = [];
	if (added > 0) parts.push(`${added} 新增`);
	if (removed > 0) parts.push(`${removed} 清空`);
	if (changed > 0) parts.push(`${changed} 修改`);
	return `${changes.length} 项变更（${parts.join("、")}）`;
}

/** 变更涉及的字段 key 集合：用于「仅显示有变更字段」等过滤 */
export function changedFieldKeys(
	changes: readonly FlowFieldChange[],
): Set<string> {
	return new Set(changes.map((item) => item.fieldKey));
}
