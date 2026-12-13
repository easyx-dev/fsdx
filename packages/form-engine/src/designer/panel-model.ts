/**
 * 右栏面板的纯逻辑：类型门控、规则摘要、单号示例
 *
 * 从视图里抽出来是为了可单测——门控表决定「某个字段类型要不要显示某节」，
 * 一旦与 DSL 的语义脱节，面板会给出无效配置（如给分割线配校验规则）。
 */

import dayjs from "dayjs";
import {
	type FieldType,
	isChoiceFieldType,
	isFilterableFieldType,
	isValueFieldType,
	NUMERIC_FIELD_TYPES,
} from "../schema/form.constants";
import type {
	FormRule,
	FormRuleEffect,
	FormSerialRule,
} from "../schema/form.types";

/** 可配置 minLength / maxLength / pattern 的文本类类型 */
const TEXT_TYPES: ReadonlySet<FieldType> = new Set([
	"text",
	"textarea",
	"richText",
]);

/** 校验规则里各分组是否适用 */
export interface ValidatorGroups {
	/** 长度与正则（文本类） */
	length: boolean;
	/** 数值上下界（数值类） */
	range: boolean;
}

export function validatorGroups(type: FieldType): ValidatorGroups {
	return {
		length: TEXT_TYPES.has(type),
		range: NUMERIC_FIELD_TYPES.has(type),
	};
}

/** 整节校验规则只在值类型上出现（引用/派生/结构/AI 没有长度或数值语义） */
export function supportsValidators(type: FieldType): boolean {
	return isValueFieldType(type);
}

/** options / dictKey 只对选择类字段有意义 */
export function supportsDataSource(type: FieldType): boolean {
	return isChoiceFieldType(type);
}

/** 计算值只用于值类型字段 */
export function supportsComputed(type: FieldType): boolean {
	return isValueFieldType(type);
}

/** 统计声明只对可筛选（落库）类型有意义 */
export function supportsAnalytics(type: FieldType): boolean {
	return isFilterableFieldType(type);
}

/** 必填 / 只读对标量字段有意义；分割线、分组无输入语义 */
export function supportsInputState(type: FieldType): boolean {
	return type !== "divider" && type !== "group";
}

/** 默认值：文件类与区间类没有稳定的单值默认，富文本默认值也无编辑入口 */
const DEFAULTLESS_TYPES: ReadonlySet<FieldType> = new Set([
	"upload",
	"image",
	"richText",
	"dateRange",
]);

export function supportsDefaultValue(type: FieldType): boolean {
	return isValueFieldType(type) && !DEFAULTLESS_TYPES.has(type);
}

const EFFECT_SUMMARIES: ReadonlyArray<{
	label: string;
	match: (effect: FormRuleEffect) => boolean;
}> = [
	{ label: "隐藏", match: (effect) => effect.visible === false },
	{ label: "只读", match: (effect) => effect.disabled === true },
	{ label: "必填", match: (effect) => effect.required === true },
	{ label: "清空", match: (effect) => effect.clear === true },
	{ label: "赋值", match: (effect) => Boolean(effect.value?.trim()) },
	{
		label: "选项过滤",
		match: (effect) => Boolean(effect.optionsFrom?.trim()),
	},
];

/** 规则摘要：卡片折叠时用 Tag 展示这条规则做什么（顺序对齐冲突消解优先级） */
export function summarizeRuleEffect(effect: FormRuleEffect): string[] {
	return EFFECT_SUMMARIES.filter((entry) => entry.match(effect)).map(
		(entry) => entry.label,
	);
}

/**
 * 生成不重复的规则 id
 *
 * 原先用 `rules.length + 1`，删掉中间一条再新增会与既有 id 重号（React key 与 lint 定位都靠 id）。
 */
export function nextRuleId(rules: readonly FormRule[]): string {
	const taken = new Set(rules.map((rule) => rule.id));
	let index = 1;
	for (const rule of rules) {
		const matched = /^rule_(\d+)$/.exec(rule.id);
		if (matched) index = Math.max(index, Number(matched[1]) + 1);
	}
	let candidate = `rule_${index}`;
	while (taken.has(candidate)) {
		index += 1;
		candidate = `rule_${index}`;
	}
	return candidate;
}

/** 复制规则时的新 id（保留原 id 前缀便于人工定位） */
export function copyRuleId(rule: FormRule, rules: readonly FormRule[]): string {
	const base = rule.id.replace(/_copy\d*$/, "");
	const taken = new Set(rules.map((entry) => entry.id));
	let index = 1;
	let candidate = `${base}_copy`;
	while (taken.has(candidate)) {
		index += 1;
		candidate = `${base}_copy${index}`;
	}
	return candidate;
}

/** 默认流水位数（与服务端取号一致） */
const DEFAULT_SERIAL_DIGITS = 4;

/**
 * 单号示例：与服务端 formatSerialNo 同口径（前缀 + 日期段 + 补零流水，无分隔符）
 *
 * 只用于面板预览，不参与取号；流水固定示意 1。
 */
export function serialPreview(
	serial: FormSerialRule | undefined,
	now: dayjs.Dayjs = dayjs(),
): string {
	if (!serial) return "";
	const prefix = serial.prefix ?? "";
	const datePart = serial.dateFormat ? now.format(serial.dateFormat) : "";
	const digits = serial.digits ?? DEFAULT_SERIAL_DIGITS;
	return `${prefix}${datePart}${String(1).padStart(digits, "0")}`;
}
