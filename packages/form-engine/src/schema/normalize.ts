/**
 * 数据规范化与必填校验：客户端提交前与服务端复校验共用同一份纯逻辑
 *
 * 规范化的目的不是「修正用户的错误」，而是把前端控件的产物收敛为可入库的形态：
 * 空值统一为 null、数值字段统一为 number、多值字段统一为字符串数组、多余键剔除。
 * 真正不可接受的输入由 validateValues 报出，而不是静默改写。
 */

import {
	isChoiceFieldType,
	isDerivedFieldType,
	isStructFieldType,
} from "./form.constants";
import type { FormField, FormOption } from "./form.types";
import type { FieldState } from "./rules";

/** 数据结构化校验结果 */
export interface ValueIssue {
	fieldKey: string;
	code:
		| "required"
		| "not_a_number"
		| "not_a_string"
		| "out_of_range"
		| "too_long";
	message: string;
}

/** 取值：空字符串与 undefined 一律视为 null */
function blankToNull(value: unknown): unknown {
	if (value === undefined || value === null) return null;
	if (typeof value === "string" && value.trim() === "") return null;
	return value;
}

/** 多值字段规范化：去空、去重、保持字符串 */
function toStringArray(value: unknown): string[] {
	const source = Array.isArray(value)
		? value
		: blankToNull(value) === null
			? []
			: [value];
	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of source) {
		const text = typeof item === "string" ? item : String(item ?? "");
		if (!text) continue;
		if (seen.has(text)) continue;
		seen.add(text);
		out.push(text);
	}
	return out;
}

/**
 * 按字段类型规范化单个值
 * 派生字段与结构字段不承载用户输入，直接返回 null（调用方应忽略这些键）
 */
export function normalizeFieldValue(field: FormField, value: unknown): unknown {
	const normalized = blankToNull(value);
	if (isDerivedFieldType(field.type) || isStructFieldType(field.type))
		return null;
	if (normalized === null) return null;

	switch (field.type) {
		case "number":
		case "money": {
			const num =
				typeof normalized === "number" ? normalized : Number(normalized);
			return Number.isNaN(num) ? null : num;
		}
		case "switch":
			return Boolean(normalized);
		case "multiSelect":
		case "checkbox":
		case "upload":
		case "image":
			return toStringArray(normalized);
		default: {
			if (field.type === "reference") {
				return field.reference?.multiple
					? toStringArray(normalized)
					: String(normalized);
			}
			if (isChoiceFieldType(field.type)) return String(normalized);
			// 日期区间以 [起, 止] 字符串数组表达
			if (field.type === "dateRange")
				return toStringArray(normalized).slice(0, 2);
			return typeof normalized === "string" ? normalized : String(normalized);
		}
	}
}

/** 子表单按行规范化：只保留子字段，剔除未知键 */
function normalizeSubformRows(
	children: readonly FormField[],
	rows: unknown,
): Array<Record<string, unknown>> {
	if (!Array.isArray(rows)) return [];
	return rows.map((row) => {
		const source =
			row && typeof row === "object" ? (row as Record<string, unknown>) : {};
		const normalized: Record<string, unknown> = {};
		for (const child of children) {
			if (child.type === "subform") {
				normalized[child.key] = normalizeSubformRows(
					child.children ?? [],
					source[child.key],
				);
				continue;
			}
			if (isDerivedFieldType(child.type) || isStructFieldType(child.type))
				continue;
			normalized[child.key] = normalizeFieldValue(child, source[child.key]);
		}
		return normalized;
	});
}

/** 递归收集字段（含子表单） */
export function flattenFields(
	fields: readonly FormField[],
	out: FormField[] = [],
): FormField[] {
	for (const field of fields) {
		out.push(field);
		if (field.children?.length) flattenFields(field.children, out);
	}
	return out;
}

/** 汇总默认值：仅取承载数据的字段，子表单默认空数组 */
export function collectDefaultValues(
	fields: readonly FormField[],
	out: Record<string, unknown> = {},
): Record<string, unknown> {
	for (const field of fields) {
		if (isStructFieldType(field.type) && field.type !== "subform") continue;
		if (isDerivedFieldType(field.type)) continue;
		// 计算字段的值由公式得出，不作为初始输入值
		if (field.computed) continue;
		if (field.type === "subform") {
			out[field.key] = [];
			continue;
		}
		out[field.key] = normalizeFieldValue(field, field.defaultValue ?? null);
	}
	return out;
}

/**
 * 规范化整份数据：只保留 schema 中存在的字段，并逐字段收敛类型
 * 未知键（例如被删除字段的历史残留）一律剔除，避免脏数据入库
 */
export function normalizeFormData(
	fields: readonly FormField[],
	values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	// 按作用域递归：子表单行数据留在自己的键下，其内字段不写成顶层键；
	// 分组只是布局容器，其子字段仍共享父级作用域
	const walk = (list: readonly FormField[]) => {
		for (const field of list) {
			if (field.type === "subform") {
				out[field.key] = normalizeSubformRows(
					field.children ?? [],
					values[field.key],
				);
				continue;
			}
			if (field.type === "group") {
				walk(field.children ?? []);
				continue;
			}
			if (isDerivedFieldType(field.type) || isStructFieldType(field.type))
				continue;
			out[field.key] = normalizeFieldValue(field, values[field.key]);
		}
	};
	walk(fields);
	return out;
}

/** 只读展示选项 */
export interface FieldDisplayOptions {
	/** refId → 标签（引用字段） */
	refLabels?: Readonly<Record<string, string>>;
	/** dictKey → 选项（选择类字段的字典标签） */
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>;
}

/**
 * 字段值的只读展示文本（详情页 / 导出 / 打印共用同一口径）
 *
 * 放在纯逻辑层而不是视图层：服务端（打印与导出）也需要它，
 * 若只在 antd 子路径实现，服务端就会被拖进视图依赖。
 */
export function formatFieldDisplayValue(
	field: FormField,
	value: unknown,
	options: FieldDisplayOptions = {},
): string {
	if (value === null || value === undefined || value === "") return "—";
	if (field.type === "switch") return value ? "是" : "否";

	const labelize = (item: unknown): string => {
		const raw = typeof item === "string" ? item : String(item ?? "");
		if (field.type === "reference") return options.refLabels?.[raw] ?? raw;
		if (isChoiceFieldType(field.type)) {
			const optionList = field.options?.length
				? field.options
				: (options.dictOptions?.[field.dictKey ?? ""] ?? []);
			return optionList.find((option) => option.value === raw)?.label ?? raw;
		}
		return raw;
	};

	if (Array.isArray(value)) {
		const parts = value.map(labelize).filter(Boolean);
		return parts.length > 0 ? parts.join("、") : "—";
	}
	return labelize(value);
}

/**
 * 值校验：必填、数值、长度与范围
 *
 * states 用于排除不可见字段——隐藏字段不应阻塞提交；
 * 未提供 states 时按 schema 静态声明判断（服务端复校验的保守口径）
 */
export function validateValues(
	fields: readonly FormField[],
	values: Readonly<Record<string, unknown>>,
	states?: Readonly<Record<string, FieldState>>,
): ValueIssue[] {
	const issues: ValueIssue[] = [];
	// 校验按作用域走：子表单的行内字段由调用方按行调用本函数校验
	const valueFields: FormField[] = [];
	const collect = (list: readonly FormField[]) => {
		for (const field of list) {
			if (field.type === "group") {
				collect(field.children ?? []);
				continue;
			}
			valueFields.push(field);
		}
	};
	collect(fields);

	for (const field of valueFields) {
		if (field.type === "subform") continue;
		if (isDerivedFieldType(field.type) || isStructFieldType(field.type))
			continue;

		const state = states?.[field.key];
		// 不可见或只读的字段不参与必填校验
		if (state && (!state.visible || state.disabled)) continue;

		const value = normalizeFieldValue(field, values[field.key]);
		const empty =
			value === null ||
			(Array.isArray(value) && value.length === 0) ||
			(typeof value === "string" && value.trim() === "");

		const required = state ? state.required : (field.required ?? false);
		if (required && empty) {
			issues.push({
				fieldKey: field.key,
				code: "required",
				message: field.validators?.message ?? `「${field.label}」为必填项`,
			});
			continue;
		}
		if (empty) continue;

		const validators = field.validators;
		if (!validators) continue;

		if (field.type === "number" || field.type === "money") {
			if (typeof value !== "number") {
				issues.push({
					fieldKey: field.key,
					code: "not_a_number",
					message: `「${field.label}」必须是数字`,
				});
				continue;
			}
			if (validators.min !== undefined && value < validators.min) {
				issues.push({
					fieldKey: field.key,
					code: "out_of_range",
					message:
						validators.message ??
						`「${field.label}」不能小于 ${validators.min}`,
				});
			}
			if (validators.max !== undefined && value > validators.max) {
				issues.push({
					fieldKey: field.key,
					code: "out_of_range",
					message:
						validators.message ??
						`「${field.label}」不能大于 ${validators.max}`,
				});
			}
			continue;
		}

		if (typeof value === "string") {
			if (
				validators.minLength !== undefined &&
				value.length < validators.minLength
			) {
				issues.push({
					fieldKey: field.key,
					code: "too_long",
					message:
						validators.message ??
						`「${field.label}」至少 ${validators.minLength} 个字符`,
				});
			}
			if (
				validators.maxLength !== undefined &&
				value.length > validators.maxLength
			) {
				issues.push({
					fieldKey: field.key,
					code: "too_long",
					message:
						validators.message ??
						`「${field.label}」最多 ${validators.maxLength} 个字符`,
				});
			}
			if (
				validators.pattern !== undefined &&
				!new RegExp(validators.pattern).test(value)
			) {
				issues.push({
					fieldKey: field.key,
					code: "not_a_string",
					message: validators.message ?? `「${field.label}」格式不正确`,
				});
			}
		}
	}
	return issues;
}
