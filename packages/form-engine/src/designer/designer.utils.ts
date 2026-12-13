/**
 * 设计器的字段树操作与组件面板工具
 *
 * 纯字段树函数已下沉到 `../schema/field-tree`（AI 补丁与设计器共用），
 * 这里保留字段类型文案、默认字段与面板分组，并 re-export 树操作以维持既有导入面。
 */

import { uniqueKeyFrom } from "../schema/field-tree";
import { FIELD_TYPES, type FieldType } from "../schema/form.constants";
import type { FormField } from "../schema/form.types";

export {
	appendField,
	collectKeys,
	duplicateFieldAtPath,
	fieldsAtPath,
	insertFieldAtPath,
	isContainerPath,
	locateField,
	moveFieldTo,
	moveFieldWithinParent,
	removeFieldAtPath,
	replaceFieldAtPath,
	uniqueKeyFrom,
	updateFieldAtPath,
} from "../schema/field-tree";

/** 字段类型的中文名（组件面板、属性面板共用） */
const TYPE_LABELS: Record<FieldType, string> = {
	text: "单行文本",
	textarea: "多行文本",
	richText: "富文本",
	number: "数字",
	money: "金额",
	date: "日期",
	datetime: "日期时间",
	time: "时间",
	dateRange: "日期区间",
	select: "下拉单选",
	multiSelect: "下拉多选",
	radio: "单选组",
	checkbox: "多选组",
	switch: "开关",
	upload: "附件",
	image: "图片",
	reference: "引用",
	lookup: "取引用字段",
	rollup: "引用汇总",
	subform: "子表单",
	group: "分组",
	divider: "分割线",
	ai: "AI 字段",
};

export function fieldTypeLabel(type: FieldType): string {
	return TYPE_LABELS[type] ?? type;
}

/** 按类型生成默认字段配置：新建字段即刻可用，避免「加进来是空壳」 */
export function createDefaultField(
	type: FieldType,
	existingKeys: ReadonlySet<string>,
): FormField {
	const key = uniqueKeyFrom(type, existingKeys);
	const field: FormField = {
		key,
		type,
		label: fieldTypeLabel(type),
	};

	switch (type) {
		case "number":
		case "money":
			field.span = 8;
			break;
		case "date":
		case "datetime":
		case "time":
			field.span = 8;
			break;
		case "switch":
			field.span = 6;
			break;
		case "select":
		case "multiSelect":
		case "radio":
		case "checkbox":
			field.options = [
				{ label: "选项一", value: "option_1" },
				{ label: "选项二", value: "option_2" },
			];
			break;
		case "reference":
			field.reference = { source: "user" };
			break;
		case "lookup":
			field.lookup = { viaField: "", field: "" };
			break;
		case "rollup":
			field.rollup = { viaField: "", field: "", agg: "sum" };
			break;
		case "ai":
			field.ai = { prompt: "根据表单内容生成摘要", outputType: "text" };
			break;
		case "subform":
			field.children = [];
			break;
		case "group":
			field.children = [];
			break;
		default:
			field.span = 12;
	}
	return field;
}

/** 拖拽面板的分组（与字段类型清单共享同一份定义） */
export function paletteGroups(): Array<{ label: string; types: FieldType[] }> {
	const groups: Array<{ label: string; types: FieldType[] }> = [
		{ label: "文本", types: ["text", "textarea", "richText"] },
		{ label: "数值", types: ["number", "money"] },
		{ label: "时间", types: ["date", "datetime", "time", "dateRange"] },
		{
			label: "选择",
			types: ["select", "multiSelect", "radio", "checkbox", "switch"],
		},
		{ label: "文件", types: ["upload", "image"] },
		{ label: "引用与派生", types: ["reference", "lookup", "rollup"] },
		{ label: "智能", types: ["ai"] },
		{ label: "结构", types: ["subform", "group", "divider"] },
	];
	return groups.filter((group) =>
		group.types.every((type) =>
			(FIELD_TYPES as readonly string[]).includes(type),
		),
	);
}
