/**
 * 动态筛选栏：按 schema 生成筛选控件并产出 FormQuery 条件
 *
 * 筛选控件按字段类型映射：选项/引用 → 多选（in）、文本 → 包含、数值/日期 → 区间（between）、
 * 布尔 → 是/否（eq）。这样「设计器里加的字段」自动获得筛选能力，无需为每张表写筛选 UI。
 *
 * 只暴露可筛选字段（getFilterableFields）：派生字段（lookup/rollup）不落库、
 * 结构字段无值，二者都不参与筛选。
 */

import { Button, DatePicker, Input, InputNumber, Select, Space } from "antd";
import dayjs from "dayjs";
import { useMemo } from "react";
import type {
	FieldAccess,
	FormField,
	FormOption,
	FormSchema,
} from "../schema/form.types";
import type { FormQuery, QueryFilter, QueryGroup } from "../schema/query";
import { getFilterableFields } from "../schema/query";
import { useFormRendererContext } from "./context";
import { ReferenceSelect } from "./ReferenceSelect";

/**
 * 计算筛选栏实际渲染的字段：可筛选字段 ∩ onlyKeys ∩ 非 hidden
 *
 * 抽成纯函数以便单测锁定「字段级权限同样作用于筛选」这条口径。
 */
export function buildFilterFields(
	schema: FormSchema,
	options: {
		onlyKeys?: readonly string[];
		fieldAccess?: Readonly<Record<string, FieldAccess>>;
	} = {},
): FormField[] {
	let fields = getFilterableFields(schema);
	if (options.onlyKeys) {
		const allowed = new Set(options.onlyKeys);
		fields = fields.filter((field) => allowed.has(field.key));
	}
	if (options.fieldAccess) {
		fields = fields.filter(
			(field) => options.fieldAccess?.[field.key] !== "hidden",
		);
	}
	return fields;
}

/** 筛选栏的值：字段 key → 控件值 */
export type FilterValues = Record<string, unknown>;

/** 单字段筛选值 → 查询条件（供纯函数测试与外部复用） */
export function buildQueryFilters(
	values: FilterValues,
	fields: readonly FormField[],
): QueryFilter[] {
	const filters: QueryFilter[] = [];
	for (const field of fields) {
		const value = values[field.key];
		if (value === null || value === undefined || value === "") continue;

		switch (field.type) {
			case "switch":
				filters.push({ field: field.key, op: "eq", value: value === true });
				break;
			case "number":
			case "money": {
				const range = Array.isArray(value) ? value : [];
				const [start, end] = range;
				if (
					typeof start === "number" &&
					typeof end === "number" &&
					start <= end
				) {
					filters.push({
						field: field.key,
						op: "between",
						range: [start, end],
					});
				}
				break;
			}
			case "date":
			case "datetime": {
				const range = Array.isArray(value) ? value : [];
				const [start, end] = range;
				if (typeof start === "string" && typeof end === "string") {
					filters.push({
						field: field.key,
						op: "between",
						range: [start, end],
					});
				}
				break;
			}
			case "select":
			case "multiSelect":
			case "radio":
			case "checkbox":
			case "reference": {
				const list = Array.isArray(value) ? value : [value];
				const ids = list.filter(
					(item): item is string => typeof item === "string" && !!item,
				);
				if (ids.length === 1)
					filters.push({ field: field.key, op: "eq", value: ids[0] });
				else if (ids.length > 1)
					filters.push({ field: field.key, op: "in", values: ids });
				break;
			}
			default: {
				const text = String(value).trim();
				if (text)
					filters.push({ field: field.key, op: "contains", value: text });
			}
		}
	}
	return filters;
}

/** 把条件清单组装为查询（无条件时返回不含 filters 的查询） */
export function mergeFiltersIntoQuery(
	base: FormQuery,
	filters: readonly QueryFilter[],
): FormQuery {
	if (filters.length === 0) {
		const { filters: _removed, ...rest } = base;
		return rest;
	}
	const group: QueryGroup = { op: "and", conditions: [...filters] };
	return { ...base, filters: group };
}

export interface QueryFilterBarProps {
	schema: FormSchema;
	/** 字段级权限：hidden 字段不提供筛选控件（与列表列保持一致） */
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
	values: FilterValues;
	onValuesChange: (values: FilterValues) => void;
	/** 只显示这些字段的筛选控件 */
	onlyKeys?: readonly string[];
}

/** 单个筛选控件 */
function FilterControl(props: {
	field: FormField;
	value: unknown;
	onChange: (value: unknown) => void;
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>;
}) {
	const context = useFormRendererContext();
	const { field, value, onChange, dictOptions } = props;
	const options: FormOption[] = field.options?.length
		? [...field.options]
		: [...(dictOptions?.[field.dictKey ?? ""] ?? [])];

	switch (field.type) {
		case "switch":
			return (
				<Select
					allowClear
					placeholder={field.label}
					style={{ minWidth: 110 }}
					value={value === undefined ? undefined : value === true}
					onChange={(next) => onChange(next)}
					options={[
						{ value: true, label: "是" },
						{ value: false, label: "否" },
					]}
				/>
			);
		case "number":
		case "money":
			return (
				<Space.Compact>
					<InputNumber
						placeholder="最小"
						style={{ width: 100 }}
						value={
							Array.isArray(value)
								? (value[0] as number | undefined)
								: undefined
						}
						onChange={(next) =>
							onChange([next ?? null, Array.isArray(value) ? value[1] : null])
						}
					/>
					<InputNumber
						placeholder="最大"
						style={{ width: 100 }}
						value={
							Array.isArray(value)
								? (value[1] as number | undefined)
								: undefined
						}
						onChange={(next) =>
							onChange([Array.isArray(value) ? value[0] : null, next ?? null])
						}
					/>
				</Space.Compact>
			);
		case "date":
		case "datetime": {
			const range = Array.isArray(value) ? (value as string[]) : [];
			const start = range[0] ? dayjs(range[0]) : null;
			const end = range[1] ? dayjs(range[1]) : null;
			return (
				<DatePicker.RangePicker
					value={start && end ? [start, end] : null}
					onChange={(next) =>
						onChange(
							next?.[0] && next[1]
								? [
										next[0].format(
											field.type === "date"
												? "YYYY-MM-DD"
												: "YYYY-MM-DD HH:mm:ss",
										),
										next[1].format(
											field.type === "date"
												? "YYYY-MM-DD"
												: "YYYY-MM-DD HH:mm:ss",
										),
									]
								: undefined,
						)
					}
				/>
			);
		}
		case "select":
		case "multiSelect":
		case "radio":
		case "checkbox": {
			const multiple =
				field.type === "multiSelect" || field.type === "checkbox";
			return (
				<Select
					allowClear
					mode={multiple ? "multiple" : undefined}
					placeholder={field.label}
					style={{ minWidth: 140 }}
					value={
						multiple
							? ((value as string[]) ?? [])
							: ((value as string | undefined) ?? undefined)
					}
					onChange={(next) => onChange(multiple ? (next ?? []) : next)}
					options={options}
				/>
			);
		}
		case "reference": {
			const source = field.reference
				? context.runtime?.references.get(field.reference.source)
				: undefined;
			return (
				<div style={{ minWidth: 180 }}>
					<ReferenceSelect
						multiple
						value={(value as string[]) ?? []}
						onChange={(next) => onChange(next)}
						source={source}
						refLabels={context.refLabels}
						formCode={field.reference?.formCode}
						placeholder={`筛选${field.label}`}
					/>
				</div>
			);
		}
		default:
			return (
				<Input
					allowClear
					placeholder={`搜索${field.label}`}
					style={{ minWidth: 160 }}
					value={(value as string) ?? ""}
					onChange={(event) => onChange(event.target.value)}
				/>
			);
	}
}

/** 筛选栏：不含触发查询的按钮（查询由调用方在值变化后自行发起，便于加防抖） */
export function QueryFilterBar(props: QueryFilterBarProps) {
	const context = useFormRendererContext();
	const fields = useMemo(
		() =>
			buildFilterFields(props.schema, {
				onlyKeys: props.onlyKeys,
				fieldAccess: props.fieldAccess,
			}),
		[props.schema, props.onlyKeys, props.fieldAccess],
	);

	if (fields.length === 0) return null;

	return (
		<Space wrap size={12} style={{ marginBottom: 16 }}>
			{fields.map((field) => (
				<FilterControl
					key={field.key}
					field={field}
					value={props.values[field.key]}
					onChange={(next) =>
						props.onValuesChange({ ...props.values, [field.key]: next })
					}
					dictOptions={context.dictOptions}
				/>
			))}
			<Button
				type="link"
				onClick={() => props.onValuesChange({})}
				disabled={Object.keys(props.values).length === 0}
			>
				重置筛选
			</Button>
		</Space>
	);
}
