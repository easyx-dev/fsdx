/**
 * 数据列工厂：由 schema 生成表格列定义
 *
 * 遵守项目列规范：每列显式 width、恰好一列 elastic、长文本列 ellipsis、
 * 时间列交给 ProTable 的 valueType（不手写 dayjs 格式化）。
 * 字段级权限为 hidden 的字段不生成列——列表是最容易漏掉权限过滤的地方之一。
 */

import { COLUMN_WIDTH, type ProColumnType } from "@fsdx/ui-spa/table";
import { Space, Tag, Typography } from "antd";
import type { ReactNode } from "react";
import type { FieldAccess, FormField, FormOption, FormSchema } from "../schema";
import { flattenFields } from "../schema/normalize";

/** 列工厂选项 */
export interface DataColumnOptions {
	/** 字段级权限：hidden 的字段不生成列 */
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
	/** refId → 标签 */
	refLabels?: Readonly<Record<string, string>>;
	/** 字典选项：dictKey → 选项 */
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>;
	/** 作为弹性列的字段 key；缺省取第一个文本字段 */
	elasticKey?: string;
	/** 只生成这些字段的列 */
	onlyKeys?: readonly string[];
}

/** 字段类型 → 列宽 */
function widthOf(field: FormField): number {
	switch (field.type) {
		case "switch":
			return COLUMN_WIDTH.toggle;
		case "datetime":
			return COLUMN_WIDTH.timeSecond;
		case "date":
		case "time":
			return COLUMN_WIDTH.time;
		case "number":
		case "money":
			return 120;
		case "select":
		case "multiSelect":
		case "radio":
		case "checkbox":
			return COLUMN_WIDTH.tag;
		case "reference":
			return COLUMN_WIDTH.shortText;
		case "text":
		case "textarea":
		case "richText":
			// 长文本可读下限：窄屏出现横向滚动也优先保证可读
			return 340;
		default:
			return COLUMN_WIDTH.shortText;
	}
}

/** 取字段的可选项 */
function optionsOf(
	field: FormField,
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>,
): FormOption[] {
	if (field.options?.length) return [...field.options];
	if (field.dictKey) return [...(dictOptions?.[field.dictKey] ?? [])];
	return [];
}

/** 生成单列的 render（值 → 展示） */
function renderCell(
	field: FormField,
	value: unknown,
	options: DataColumnOptions,
): ReactNode {
	if (value === null || value === undefined || value === "") return "—";
	const reference = (item: unknown): string => {
		const raw = String(item ?? "");
		return options.refLabels?.[raw] ?? raw;
	};
	if (field.type === "switch") return value ? "是" : "否";
	if (field.type === "reference") {
		const list = Array.isArray(value) ? value : [value];
		const labels = list.map(reference).filter(Boolean);
		if (labels.length <= 1) return labels[0] ?? "—";
		return (
			<Space size={4} wrap>
				{labels.map((label) => (
					<Tag key={label}>{label}</Tag>
				))}
			</Space>
		);
	}
	if (
		field.type === "select" ||
		field.type === "multiSelect" ||
		field.type === "radio" ||
		field.type === "checkbox"
	) {
		const options4 = optionsOf(field, options.dictOptions);
		const toLabel = (item: unknown) => {
			const raw = String(item ?? "");
			return options4.find((option) => option.value === raw)?.label ?? raw;
		};
		const list = Array.isArray(value) ? value : [value];
		const labels = list.map(toLabel).filter(Boolean);
		if (labels.length <= 1) return labels[0] ?? "—";
		return (
			<Space size={4} wrap>
				{labels.map((label) => (
					<Tag key={label}>{label}</Tag>
				))}
			</Space>
		);
	}
	if (Array.isArray(value)) return value.map(String).join("、");
	if (typeof value === "object") return JSON.stringify(value);
	if (field.type === "richText") {
		// 富文本以纯文本预览，避免把整段 HTML 塞进表格
		const text = String(value).replace(/<[^>]+>/g, "");
		return <Typography.Text ellipsis>{text}</Typography.Text>;
	}
	return String(value);
}

/**
 * 由 schema 生成数据列
 * 派生字段（lookup/rollup）不参与筛选排序，但仍可作为列展示（值由调用方预先解析）
 */
export function buildFormDataColumns(
	schema: FormSchema,
	options: DataColumnOptions = {},
): ProColumnType[] {
	let fields = flattenFields(schema.fields).filter(
		(field) =>
			field.type !== "subform" &&
			field.type !== "group" &&
			field.type !== "divider",
	);
	if (options.onlyKeys) {
		const allowed = new Set(options.onlyKeys);
		fields = fields.filter((field) => allowed.has(field.key));
	}
	fields = fields.filter(
		(field) => options.fieldAccess?.[field.key] !== "hidden",
	);

	// 弹性列：优先指定，其次标题字段，最后第一个文本字段
	const elasticKey =
		options.elasticKey ??
		schema.titleFieldKey ??
		fields.find((field) => field.type === "text" || field.type === "textarea")
			?.key;

	return fields.map((field) => {
		const base: ProColumnType = {
			title: field.label,
			dataIndex: field.key,
			key: field.key,
			width: widthOf(field),
			ellipsis: true,
			emptyText: "—",
			render: (_value: unknown, record: unknown) =>
				renderCell(
					field,
					(record as Record<string, unknown>)[field.key],
					options,
				),
		};
		if (field.type === "datetime") base.valueType = "dateTime";
		if (field.type === "date") base.valueType = "dateTimeMinute";
		if (field.key === elasticKey) base.elastic = true;
		return base;
	});
}
