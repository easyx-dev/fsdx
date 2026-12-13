/**
 * 字段级变更 diff：由相邻两份数据快照求出「谁改了哪个字段、从什么改成什么」
 *
 * 为什么不逐字段记录变更日志表：写放大远小于逐字段写日志，且天然支持回退到任一修订版本。
 * 变更明细在读取时按需 diff，历史快照只增不改。
 *
 * 子表单按行比较：行数变化单独报告，字段变化以 `items[0].amount` 这类路径定位。
 */

import type { FormField, JsonValue } from "./form.types";

/** 变更类型：置值 / 清空 */
export type ChangeKind = "set" | "cleared";

/** 单字段变更 */
export interface FieldChange {
	/** 数据路径：顶层为字段 key，子表单为 `items[0].amount` */
	path: string;
	/** 所属字段 key */
	fieldKey: string;
	before: JsonValue;
	after: JsonValue;
	kind: ChangeKind;
}

/** 深比较：仅处理 JSON 原生结构与数组（表单数据的取值域） */
function isEqual(left: unknown, right: unknown): boolean {
	if (left === right) return true;
	if (left === null || right === null) return left === right;
	if (Array.isArray(left) && Array.isArray(right)) {
		if (left.length !== right.length) return false;
		return left.every((item, index) => isEqual(item, right[index]));
	}
	if (typeof left === "object" && typeof right === "object") {
		const leftKeys = Object.keys(left as Record<string, unknown>);
		const rightKeys = Object.keys(right as Record<string, unknown>);
		if (leftKeys.length !== rightKeys.length) return false;
		return leftKeys.every((key) =>
			isEqual(
				(left as Record<string, unknown>)[key],
				(right as Record<string, unknown>)[key],
			),
		);
	}
	return false;
}

/** 是否为空值（null / undefined / 空串 / 空数组） */
function isEmpty(value: unknown): boolean {
	if (value === null || value === undefined) return true;
	if (typeof value === "string") return value.trim() === "";
	if (Array.isArray(value)) return value.length === 0;
	return false;
}

/**
 * 比较两份数据快照
 * @param before 旧快照
 * @param after 新快照
 * @param fields 表单字段（用于识别子表单并递归）
 */
export function diffFormData(
	before: Readonly<Record<string, JsonValue>>,
	after: Readonly<Record<string, JsonValue>>,
	fields: readonly FormField[],
): FieldChange[] {
	const changes: FieldChange[] = [];

	const compareValue = (
		path: string,
		fieldKey: string,
		prev: JsonValue,
		next: JsonValue,
	) => {
		if (isEqual(prev, next)) return;
		changes.push({
			path,
			fieldKey,
			before: prev ?? null,
			after: next ?? null,
			kind: isEmpty(next) ? "cleared" : "set",
		});
	};

	const walk = (
		list: readonly FormField[],
		prevScope: Readonly<Record<string, JsonValue>>,
		nextScope: Readonly<Record<string, JsonValue>>,
		pathPrefix: string,
	) => {
		for (const field of list) {
			const path = pathPrefix ? `${pathPrefix}.${field.key}` : field.key;
			if (field.type === "subform") {
				const prevRows = Array.isArray(prevScope[field.key])
					? (prevScope[field.key] as Array<Record<string, JsonValue>>)
					: [];
				const nextRows = Array.isArray(nextScope[field.key])
					? (nextScope[field.key] as Array<Record<string, JsonValue>>)
					: [];
				if (prevRows.length !== nextRows.length) {
					changes.push({
						path,
						fieldKey: field.key,
						before: prevRows.length,
						after: nextRows.length,
						kind: nextRows.length === 0 ? "cleared" : "set",
					});
				}
				const rowCount = Math.min(prevRows.length, nextRows.length);
				for (let index = 0; index < rowCount; index++) {
					walk(
						field.children ?? [],
						prevRows[index] ?? {},
						nextRows[index] ?? {},
						`${path}[${index}]`,
					);
				}
				continue;
			}
			if (field.type === "group") {
				walk(field.children ?? [], prevScope, nextScope, path);
				continue;
			}
			compareValue(path, field.key, prevScope[field.key], nextScope[field.key]);
		}
	};

	walk(fields, before, after, "");
	return changes;
}

/** 变更摘要：用于列表页的「最近修改」展示 */
export function summarizeChanges(changes: readonly FieldChange[]): string {
	if (changes.length === 0) return "无字段变更";
	if (changes.length === 1) {
		const [change] = changes;
		return change.kind === "cleared"
			? `清空「${change.fieldKey}」`
			: `修改「${change.fieldKey}」`;
	}
	return `修改 ${changes.length} 个字段`;
}
