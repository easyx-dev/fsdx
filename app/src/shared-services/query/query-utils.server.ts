/**
 * 通用查询工具函数：软删除条件、排序构建、分页执行
 */
import {
	type AnyColumn,
	asc,
	desc,
	isNull,
	or,
	type SQL,
	type SQLWrapper,
	sql,
} from "drizzle-orm";
import type { PaginatedResult, SortOrder } from "#/types/query";

/** 默认分页值 */
export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;

/** 构建软删除条件：`isNull(table.deletedAt)` */
export function notDeleted(deletedAtColumn: SQLWrapper): SQL {
	return isNull(deletedAtColumn);
}

/**
 * jsonb 数组包含判据：`column @> '["value"]'::jsonb`
 *
 * 用途：角色等以 jsonb 数组存 id 的列（无关联表）按「是否含某 id」筛选。
 * 值经 `JSON.stringify` 后由参数化模板绑定，不拼接字符串。
 */
export function jsonbArrayContains(column: SQLWrapper, value: string): SQL {
	return sql`${column} @> ${JSON.stringify([value])}::jsonb`;
}

/**
 * 命中任一值：把多个 `jsonbArrayContains` 用 `or` 组合
 *
 * 值列表为空时返回 `undefined`（不生成条件）——「空数组即不过滤」这条口径因此只有一处实现，
 * 调用方无需各自判空；`and(...)` 会忽略 `undefined`。
 */
export function matchAnyJsonbArrayValue(
	column: SQLWrapper,
	values: string[] | undefined,
): SQL | undefined {
	if (!values || values.length === 0) return undefined;
	return or(...values.map((value) => jsonbArrayContains(column, value)));
}

export function paginationOffset(page: number, pageSize: number): number {
	return (page - 1) * pageSize;
}

/**
 * 安全构建排序子句：通过字段映射表校验 sortField，防止非法字段注入
 * @param fieldMap 排序字段映射表（key → 列对象）
 * @param sortField 前端传入的排序字段名
 * @param sortOrder 排序方向 ("ascend" | "descend")
 * @param defaultField 无有效排序参数时的默认字段
 */
export function buildSortClause<
	T extends Record<string, AnyColumn | SQLWrapper>,
>(
	fieldMap: T,
	sortField: string | undefined,
	sortOrder: SortOrder | undefined,
	defaultField: keyof T,
): SQL {
	const col = (sortField && fieldMap[sortField]) || fieldMap[defaultField];
	return sortOrder === "ascend" ? asc(col) : desc(col);
}

/**
 * 执行分页查询：并行执行数据查询和计数查询，返回标准分页结构
 */
export async function executePaginatedQuery<T>(
	dataQuery: Promise<T[]>,
	countQuery: Promise<number>,
	page: number,
	pageSize: number,
): Promise<PaginatedResult<T>> {
	const [records, total] = await Promise.all([dataQuery, countQuery]);
	return { records, total, page, pageSize };
}
