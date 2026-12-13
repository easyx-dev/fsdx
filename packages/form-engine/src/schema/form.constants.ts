/**
 * 表单引擎的字段类型与聚合常量：渲染器、设计器组件面板与 AI 契约 prompt 共享同一份清单
 * 新增字段类型时必须同步：这里 → form.schema.ts 的类型校验 → antd/fields 控件映射 → AI prompt
 */

/** 值类型：承载数据、可参与校验与统计 */
export const VALUE_FIELD_TYPES = [
	"text",
	"textarea",
	"number",
	"money",
	"date",
	"datetime",
	"dateRange",
	"time",
	"select",
	"multiSelect",
	"radio",
	"checkbox",
	"switch",
	"richText",
	"upload",
	"image",
] as const;

/** 引用类型：值为不透明 refId，由宿主适配器解析 */
export const REFERENCE_FIELD_TYPES = ["reference"] as const;

/** 派生类型：值实时求自引用记录，不落库 */
export const DERIVED_FIELD_TYPES = ["lookup", "rollup"] as const;

/** 异步类型：值由 AI 异步生成 */
export const AI_FIELD_TYPES = ["ai"] as const;

/** 结构类型：只承载布局与嵌套，不承载数据 */
export const STRUCT_FIELD_TYPES = ["subform", "group", "divider"] as const;

export const FIELD_TYPES = [
	...VALUE_FIELD_TYPES,
	...REFERENCE_FIELD_TYPES,
	...DERIVED_FIELD_TYPES,
	...AI_FIELD_TYPES,
	...STRUCT_FIELD_TYPES,
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

/** 设计器组件面板与 AI 契约中的分组展示顺序 */
export const FIELD_TYPE_GROUPS: ReadonlyArray<{
	label: string;
	types: readonly FieldType[];
}> = [
	{ label: "文本", types: ["text", "textarea", "richText"] },
	{ label: "数值", types: ["number", "money"] },
	{ label: "时间", types: ["date", "datetime", "time", "dateRange"] },
	{
		label: "选择",
		types: ["select", "multiSelect", "radio", "checkbox", "switch"],
	},
	{ label: "文件", types: ["upload", "image"] },
	{ label: "引用与派生", types: ["reference", "lookup", "rollup"] },
	{ label: "结构", types: ["subform", "group", "divider"] },
	{ label: "智能", types: ["ai"] },
];

/** 判断某类型是否需要 options 或 dictKey 数据源 */
const CHOICE_FIELD_TYPES: ReadonlySet<FieldType> = new Set([
	"select",
	"multiSelect",
	"radio",
	"checkbox",
]);

export function isValueFieldType(type: FieldType): boolean {
	return (VALUE_FIELD_TYPES as readonly string[]).includes(type);
}

export function isReferenceFieldType(type: FieldType): boolean {
	return (REFERENCE_FIELD_TYPES as readonly string[]).includes(type);
}

export function isDerivedFieldType(type: FieldType): boolean {
	return (DERIVED_FIELD_TYPES as readonly string[]).includes(type);
}

export function isAiFieldType(type: FieldType): boolean {
	return (AI_FIELD_TYPES as readonly string[]).includes(type);
}

export function isStructFieldType(type: FieldType): boolean {
	return (STRUCT_FIELD_TYPES as readonly string[]).includes(type);
}

export function isChoiceFieldType(type: FieldType): boolean {
	return CHOICE_FIELD_TYPES.has(type);
}

/** 可直接参与筛选与统计的字段类型（派生类型不落库，故不可筛选） */
export function isFilterableFieldType(type: FieldType): boolean {
	return isValueFieldType(type) || isReferenceFieldType(type);
}

/** 聚合方式 */
export const AGGREGATIONS = ["sum", "avg", "count", "min", "max"] as const;
export type Aggregation = (typeof AGGREGATIONS)[number];

/** 各聚合方式适用的字段类型：count 对任意值类型成立，其余要求数值语义 */
export const NUMERIC_FIELD_TYPES: ReadonlySet<FieldType> = new Set([
	"number",
	"money",
]);

export function isAggregationAllowed(
	type: FieldType,
	aggregation: Aggregation,
): boolean {
	if (aggregation === "count")
		return isValueFieldType(type) || isReferenceFieldType(type);
	return NUMERIC_FIELD_TYPES.has(type);
}

/** 单据编号的重置周期 */
export const SERIAL_RESET_PERIODS = ["none", "year", "month", "day"] as const;
export type SerialResetPeriod = (typeof SERIAL_RESET_PERIODS)[number];

/** 引用字段的取值形态 */
export type ReferenceValue = string | string[];
