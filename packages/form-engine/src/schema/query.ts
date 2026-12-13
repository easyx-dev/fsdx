/**
 * 查询 AST：与 ORM 无关的筛选/分组/指标/排序/分页描述
 *
 * 分层职责：这里只产出中立描述，由宿主（app 侧）翻译成 Drizzle SQL。
 * 好处是查询构建可在无数据库环境下单测，且换存储实现时不需要改业务调用方。
 *
 * 索引口径（决定数据量上限，写入 README）：
 * - 等值筛选（选项/引用/布尔/字典）走 data 列上的 GIN jsonb_path_ops，一个索引覆盖全部动态 key
 * - 范围筛选（日期/数值）无法用 GIN，先按 (definition_id, created_at) 收窄再在窗口内扫描
 * - 聚合用 SUM((data->>'k')::numeric)，并以 data ? 'k' 过滤 null 与类型转换失败
 */

import { z } from "zod";
import type { Aggregation, FieldType } from "./form.constants";
import { isFilterableFieldType } from "./form.constants";
import type { FormField, FormSchema, JsonValue } from "./form.types";
import { flattenFields } from "./normalize";

/** 筛选运算符 */
export const QUERY_OPERATORS = [
	"eq",
	"ne",
	"gt",
	"gte",
	"lt",
	"lte",
	"contains",
	"in",
	"empty",
	"notEmpty",
	"between",
] as const;
export type QueryOperator = (typeof QUERY_OPERATORS)[number];

/** 单个筛选条件 */
export interface QueryFilter {
	/** 字段 key（子表单内字段不参与筛选，见子表单边界约定） */
	field: string;
	op: QueryOperator;
	/** 单值（eq / ne / gt / gte / lt / lte / contains / empty / notEmpty） */
	value?: JsonValue;
	/** 多值（in） */
	values?: string[];
	/** 区间（between）：[起, 止] */
	range?: [JsonValue, JsonValue];
}

/** 条件组：可嵌套，便于表达 (A 且 B) 或 C */
export interface QueryGroup {
	op: "and" | "or";
	conditions: Array<QueryFilter | QueryGroup>;
}

/** 分组维度 */
export interface QueryGroupBy {
	field: string;
	/** 时间字段的粒度 */
	granularity?: "day" | "week" | "month" | "year";
}

/** 指标 */
export interface QueryMeasure {
	field: string;
	agg: Aggregation;
	/** 输出别名，缺省为 `${field}_${agg}` */
	alias?: string;
}

/** 排序 */
export interface QuerySort {
	field: string;
	direction: "asc" | "desc";
}

/** 查询描述 */
export interface FormQuery {
	filters?: QueryGroup;
	groupBy?: QueryGroupBy[];
	measures?: QueryMeasure[];
	sort?: QuerySort[];
	page?: number;
	pageSize?: number;
}

/** 查询 AST 的 zod 校验：命名视图的 query 以 jsonb 存库，读回时必须验证 */
export const formQuerySchema = z.object({
	filters: z.lazy(() => queryGroupSchema).optional(),
	groupBy: z
		.array(
			z.object({
				field: z.string().min(1),
				granularity: z.enum(["day", "week", "month", "year"]).optional(),
			}),
		)
		.optional(),
	measures: z
		.array(
			z.object({
				field: z.string().min(1),
				agg: z.enum(["sum", "avg", "count", "min", "max"]),
				alias: z.string().optional(),
			}),
		)
		.optional(),
	sort: z
		.array(
			z.object({
				field: z.string().min(1),
				direction: z.enum(["asc", "desc"]),
			}),
		)
		.optional(),
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(500).optional(),
});

const queryFilterSchema: z.ZodType<QueryFilter> = z.object({
	field: z.string().min(1),
	op: z.enum(QUERY_OPERATORS),
	value: z.json().optional(),
	values: z.array(z.string()).optional(),
	range: z.tuple([z.json(), z.json()]).optional(),
});

const queryGroupSchema: z.ZodType<QueryGroup> = z.object({
	op: z.enum(["and", "or"]),
	conditions: z.array(
		z.union([queryFilterSchema, z.lazy(() => queryGroupSchema)]),
	),
});

/** 默认每页条数 */
export const DEFAULT_PAGE_SIZE = 20;

/** 可筛选字段：显式声明优先，缺省按类型推导；派生与结构字段不可筛选 */
export function getFilterableFields(schema: FormSchema): FormField[] {
	return flattenFields(schema.fields).filter((field) => {
		if (field.analytics?.hidden) return false;
		if (field.analytics?.asFilter === false) return false;
		return isFilterableFieldType(field.type);
	});
}

/** 可分组维度：选项/引用/布尔/日期/文本均可作为维度 */
export function getDimensionFields(schema: FormSchema): FormField[] {
	return flattenFields(schema.fields).filter((field) => {
		if (field.analytics?.hidden) return false;
		if (field.analytics?.asDimension === false) return false;
		return isFilterableFieldType(field.type);
	});
}

/** 可作为指标的字段：数值类默认是 sum/avg 指标，其余可按 count 统计 */
export function getMeasureFields(schema: FormSchema): FormField[] {
	return flattenFields(schema.fields).filter((field) => {
		if (field.analytics?.hidden) return false;
		return (
			field.analytics?.measure !== undefined ||
			field.type === "number" ||
			field.type === "money"
		);
	});
}

/** 字段类型的默认聚合：数值类求 sum，其余只做计数 */
export function defaultAggregationFor(field: FormField): Aggregation {
	if (field.analytics?.measure) return field.analytics.measure;
	return field.type === "number" || field.type === "money" ? "sum" : "count";
}

/** 新建查询：表单单表单场景默认按提交时间倒序 */
export function createEmptyQuery(): FormQuery {
	return { page: 1, pageSize: DEFAULT_PAGE_SIZE, sort: [] };
}

/** 判断查询是否含聚合（决定走明细查询还是统计查询） */
export function isAggregateQuery(query: FormQuery): boolean {
	return Boolean(query.groupBy?.length || query.measures?.length);
}

/** 统计分组与指标是否都落在合法字段上（服务端执行前的守卫） */
export function validateQueryFields(
	query: FormQuery,
	schema: FormSchema,
): string[] {
	const errors: string[] = [];
	const fieldMap = new Map(
		flattenFields(schema.fields).map((field) => [field.key, field]),
	);

	const collectFilters = (group: QueryGroup) => {
		for (const condition of group.conditions) {
			if ("conditions" in condition) {
				collectFilters(condition);
				continue;
			}
			const field = fieldMap.get(condition.field);
			if (!field) {
				errors.push(`筛选字段「${condition.field}」不存在`);
				continue;
			}
			if (!isFilterableFieldType(field.type)) {
				errors.push(`字段「${condition.field}」不支持筛选`);
			}
		}
	};
	if (query.filters) collectFilters(query.filters);

	for (const dimension of query.groupBy ?? []) {
		const field = fieldMap.get(dimension.field);
		if (!field) errors.push(`分组字段「${dimension.field}」不存在`);
		else if (dimension.granularity && !isTemporal(field.type)) {
			errors.push(`字段「${dimension.field}」不是时间类型，不能按时间粒度分组`);
		}
	}

	for (const measure of query.measures ?? []) {
		const field = fieldMap.get(measure.field);
		if (!field) {
			errors.push(`指标字段「${measure.field}」不存在`);
			continue;
		}
		if (
			measure.agg !== "count" &&
			field.type !== "number" &&
			field.type !== "money"
		) {
			errors.push(`字段「${measure.field}」不支持聚合「${measure.agg}」`);
		}
	}

	for (const sort of query.sort ?? []) {
		if (!fieldMap.has(sort.field))
			errors.push(`排序字段「${sort.field}」不存在`);
	}

	return errors;
}

/** 是否为时间类型（决定能否按时间粒度分组） */
function isTemporal(type: FieldType): boolean {
	return type === "date" || type === "datetime";
}
