/**
 * 查询翻译层：FormQuery / 数据权限条件 → Drizzle SQL
 *
 * 分层理由：查询 AST 与数据权限都是与 ORM 无关的中立描述（在 form-engine 包内），
 * 翻译成 SQL 需要知道表结构，因此留在 app。这样 AST 构建可在无数据库环境下单测，
 * 换存储实现时也不用改业务调用方。
 *
 * 索引口径（已由迁移落实）：
 * - 等值筛选走 data 列上的 GIN jsonb_path_ops
 * - 范围筛选无法用 GIN，先按 (definition_id, created_at) 收窄
 * - 聚合对数值做正则守卫后再 ::numeric，避免脏值导致整条查询报错
 */

import type {
	Aggregation,
	DataScopeCondition,
	FormQuery,
	JsonValue,
	QueryFilter,
	QueryGroup,
} from "@fsdx/form-engine/schema";
import type { AnyColumn, SQL } from "drizzle-orm";
import {
	and,
	asc,
	desc,
	eq,
	gte,
	inArray,
	lte,
	ne,
	or,
	sql,
} from "drizzle-orm";
import { db } from "#/db/index";
import { clientUserDept, formInstance } from "#/db/schema";
import { notDeleted } from "#/shared-services/query/query-utils.server";

/** 数值文本守卫：非数值不参与聚合/范围比较，返回 null 而非抛错 */
function numericText(field: string): SQL {
	return sql`case when (${formInstance.data}->>${field}) ~ '^-?[0-9]+(\\.[0-9]+)?$'
		then (${formInstance.data}->>${field})::numeric else null end`;
}

/** 日期文本：ISO 字符串可直接做词法比较 */
function dateText(field: string): SQL {
	return sql`(${formInstance.data}->>${field})`;
}

/** 单条筛选条件 → SQL */
function filterToSql(filter: QueryFilter): SQL {
	const { field, op, value, values, range } = filter;
	const text = sql`(${formInstance.data}->>${field})`;

	switch (op) {
		case "contains":
			return sql`${text} ilike ${`%${String(value ?? "")}%`}`;
		case "empty":
			return sql`(${text} is null or ${text} = '')`;
		case "notEmpty":
			return sql`(${text} is not null and ${text} <> '')`;
		case "in":
			return values && values.length > 0
				? inArray(text, [...values])
				: sql`false`;
		case "between": {
			const [start, end] = range ?? [null, null];
			if (typeof start === "number" && typeof end === "number") {
				return and(
					gte(numericText(field), start),
					lte(numericText(field), end),
				) as SQL;
			}
			if (start === null || end === null) return sql`true`;
			return and(
				gte(dateText(field), String(start)),
				lte(dateText(field), String(end)),
			) as SQL;
		}
		case "gt":
			return gtOrLt(field, value, ">");
		case "gte":
			return gtOrLt(field, value, ">=");
		case "lt":
			return gtOrLt(field, value, "<");
		case "lte":
			return gtOrLt(field, value, "<=");
		case "ne":
			return sql`${text} <> ${String(value ?? "")}`;
		default:
			// eq：布尔值按文本比较，保证与存储形态一致
			return sql`${text} = ${typeof value === "boolean" ? String(value) : String(value ?? "")}`;
	}
}

/** 大小比较：数值走 numeric 守卫，否则按文本比较 */
function gtOrLt(
	field: string,
	value: unknown,
	operator: ">" | ">=" | "<" | "<=",
): SQL {
	if (typeof value === "number") {
		const expr = numericText(field);
		switch (operator) {
			case ">":
				return sql`${expr} > ${value}`;
			case ">=":
				return sql`${expr} >= ${value}`;
			case "<":
				return sql`${expr} < ${value}`;
			default:
				return sql`${expr} <= ${value}`;
		}
	}
	const text = dateText(field);
	switch (operator) {
		case ">":
			return sql`${text} > ${String(value ?? "")}`;
		case ">=":
			return sql`${text} >= ${String(value ?? "")}`;
		case "<":
			return sql`${text} < ${String(value ?? "")}`;
		default:
			return sql`${text} <= ${String(value ?? "")}`;
	}
}

/** 条件组递归 → SQL（空组返回 true，避免误挡全部数据） */
function groupToSql(group: QueryGroup): SQL {
	const parts = group.conditions
		.map((condition) =>
			"conditions" in condition
				? groupToSql(condition)
				: filterToSql(condition),
		)
		.filter(Boolean);
	if (parts.length === 0) return sql`true`;
	const joined = group.op === "and" ? and(...parts) : or(...parts);
	return (joined ?? sql`true`) as SQL;
}

/**
 * 数据权限条件 → SQL
 *
 * 三种分支：
 * - submitter：本人提交
 * - ownerField：本人是负责人（表单声明的 ownerFieldKey）
 * - submitterDept：提交人主部门在允许集合内（用子查询，避免 join 产生重复行）
 *
 * anyOf 且无分支时返回 false（fail-closed）——配置缺失不得变成越权入口。
 */
/** 数据权限翻译所需的最小表结构：允许传入别名表（报表 join 场景） */
export interface ScopedInstanceTable {
	submitterId: AnyColumn;
	data: AnyColumn;
}

export function dataScopeToSql(
	condition: DataScopeCondition,
	table: ScopedInstanceTable = formInstance,
): SQL {
	if (condition.kind === "all") return sql`true`;
	if (condition.clauses.length === 0) return sql`false`;

	const parts = condition.clauses.map((clause) => {
		switch (clause.kind) {
			case "submitter":
				return eq(table.submitterId, clause.userId);
			case "ownerField":
				return sql`(${table.data}->>${clause.fieldKey}) = ${clause.userId}`;
			case "submitterDept":
				// 部门集合为空视为无人可见
				if (clause.deptIds.length === 0) return sql`false`;
				return inArray(
					table.submitterId,
					db
						.select({ userId: clientUserDept.userId })
						.from(clientUserDept)
						.where(inArray(clientUserDept.deptId, [...clause.deptIds])),
				);
			default:
				// 未知分支按拒绝处理（数据权限宁可少放行）
				return sql`false`;
		}
	});
	return (or(...parts) ?? sql`false`) as SQL;
}

/** 实例列表查询条件与排序 */
export interface InstanceListParams {
	definitionId: string;
	query?: FormQuery;
	/** 数据权限条件（缺省表示全部可见） */
	dataScope?: DataScopeCondition;
}

/** 组装列表查询的 where（定义 + 未删除 + 查询条件 + 数据权限） */
function buildListWhere(params: InstanceListParams): SQL {
	const conditions: SQL[] = [
		eq(formInstance.definitionId, params.definitionId),
		notDeleted(formInstance.deletedAt),
	];
	// 列表展示所有已提交过的状态（审批中/通过/驳回/退回等）；草稿由「我发起的」单独查询
	conditions.push(ne(formInstance.status, "draft"));
	if (params.dataScope) conditions.push(dataScopeToSql(params.dataScope));
	if (params.query?.filters) conditions.push(groupToSql(params.query.filters));
	return and(...conditions) as SQL;
}

/** 排序：时间列走真实列，其余走 jsonb 文本 */
function buildOrderBy(sorts: FormQuery["sort"]): SQL[] {
	if (!sorts?.length) return [desc(formInstance.createdAt)];
	return sorts.map((sort) => {
		switch (sort.field) {
			case "createdAt":
				return sort.direction === "desc"
					? desc(formInstance.createdAt)
					: asc(formInstance.createdAt);
			case "updatedAt":
				return sort.direction === "desc"
					? desc(formInstance.updatedAt)
					: asc(formInstance.updatedAt);
			case "submittedAt":
				return sort.direction === "desc"
					? desc(formInstance.submittedAt)
					: asc(formInstance.submittedAt);
			default: {
				const expr = sql`(${formInstance.data}->>${sort.field})`;
				return sort.direction === "desc" ? desc(expr) : asc(expr);
			}
		}
	});
}

/** 分页查询实例列表 */
export async function listFormInstances(params: InstanceListParams) {
	const page = params.query?.page ?? 1;
	const pageSize = params.query?.pageSize ?? 20;
	const where = buildListWhere(params);

	const [records, total] = await Promise.all([
		db
			.select({
				id: formInstance.id,
				definitionId: formInstance.definitionId,
				data: formInstance.data,
				status: formInstance.status,
				submitterId: formInstance.submitterId,
				submittedAt: formInstance.submittedAt,
				createdAt: formInstance.createdAt,
				updatedAt: formInstance.updatedAt,
			})
			.from(formInstance)
			.where(where)
			.orderBy(...buildOrderBy(params.query?.sort))
			.limit(pageSize)
			.offset((page - 1) * pageSize),
		db.$count(db.select().from(formInstance).where(where)),
	]);

	return { records, total, page, pageSize };
}

/** 分组表达式：时间粒度用文本截取，避免无效日期导致 cast 报错 */
function dimensionExpr(field: string, granularity?: string): SQL {
	if (!granularity) return sql`(${formInstance.data}->>${field})`;
	switch (granularity) {
		case "year":
			return sql`substring(${formInstance.data}->>${field}, 1, 4)`;
		case "month":
			return sql`substring(${formInstance.data}->>${field}, 1, 7)`;
		case "week":
			return sql`case when (${formInstance.data}->>${field}) ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
				then to_char(date_trunc('week', (${formInstance.data}->>${field})::date), 'IYYY-IW') else null end`;
		default:
			return sql`substring(${formInstance.data}->>${field}, 1, 10)`;
	}
}

/** 指标表达式 */
function measureExpr(field: string, agg: Aggregation): SQL {
	if (agg === "count") return sql<number>`count(*)::int`;
	const numeric = numericText(field);
	switch (agg) {
		case "sum":
			return sql<number>`coalesce(sum(${numeric}), 0)::float8`;
		case "avg":
			return sql<number>`avg(${numeric})::float8`;
		case "min":
			return sql<number>`min(${numeric})::float8`;
		case "max":
			return sql<number>`max(${numeric})::float8`;
		default:
			return sql<number>`count(*)::int`;
	}
}

/** 统计查询结果 */
export interface AggregateResult {
	columns: Array<{ key: string; kind: "dimension" | "measure" }>;
	rows: Array<Record<string, JsonValue>>;
}

/**
 * 聚合查询：维度分组 + 指标聚合
 *
 * 子表单字段不参与聚合（数组展开需 jsonb_array_elements + LATERAL，复杂度与收益不成比例），
 * 需要时请先在表单里把指标做成顶层字段。
 */
export async function aggregateFormInstances(
	params: InstanceListParams,
): Promise<AggregateResult> {
	const query = params.query ?? {};
	const dimensions = query.groupBy ?? [];
	const measures = query.measures?.length
		? query.measures
		: [{ field: "id", agg: "count" as Aggregation }];

	const selectObject: Record<string, SQL> = {};
	for (const dimension of dimensions) {
		selectObject[dimension.field] = dimensionExpr(
			dimension.field,
			dimension.granularity,
		);
	}
	for (const measure of measures) {
		const alias = measure.alias ?? `${measure.field}_${measure.agg}`;
		selectObject[alias] = measureExpr(measure.field, measure.agg);
	}

	const where = buildListWhere(params);
	let builder = db.select(selectObject).from(formInstance).where(where);

	if (dimensions.length > 0) {
		// 用列序号分组：维度表达式含绑定参数，若在 GROUP BY 里再写一遍会得到不同的参数位，
		// Postgres 会判定「select 中的表达式未出现在 group by」而报错
		builder = builder.groupBy(
			...dimensions.map((_dimension, index) => sql.raw(String(index + 1))),
		) as typeof builder;
	}

	const rows = (await builder.limit(1000)) as Array<Record<string, JsonValue>>;

	return {
		columns: [
			...dimensions.map((dimension) => ({
				key: dimension.field,
				kind: "dimension" as const,
			})),
			...measures.map((measure) => ({
				key: measure.alias ?? `${measure.field}_${measure.agg}`,
				kind: "measure" as const,
			})),
		],
		rows,
	};
}

/**
 * 导出用：按查询条件取全量（上限保护），不做分页
 * 上限同时是性能护栏与误操作保护，超限应改用统计或分批导出
 */
export const EXPORT_ROW_LIMIT = 10_000;

export async function listFormInstancesForExport(params: InstanceListParams) {
	const where = buildListWhere(params);
	const rows = await db
		.select({
			id: formInstance.id,
			submitterId: formInstance.submitterId,
			submittedAt: formInstance.submittedAt,
			createdAt: formInstance.createdAt,
			data: formInstance.data,
			refSnapshot: formInstance.refSnapshot,
		})
		.from(formInstance)
		.where(where)
		.orderBy(desc(formInstance.createdAt))
		.limit(EXPORT_ROW_LIMIT);
	return rows;
}

/** 「我发起的」：含草稿与已提交，只按提交人过滤（数据权限不适用——本人数据天然可见） */
export async function listOwnInstances(params: {
	submitterId: string;
	definitionId?: string;
	page?: number;
	pageSize?: number;
}) {
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const conditions: SQL[] = [
		eq(formInstance.submitterId, params.submitterId),
		notDeleted(formInstance.deletedAt),
	];
	if (params.definitionId) {
		conditions.push(eq(formInstance.definitionId, params.definitionId));
	}
	const where = and(...conditions) as SQL;

	const [records, total] = await Promise.all([
		db
			.select({
				id: formInstance.id,
				definitionId: formInstance.definitionId,
				status: formInstance.status,
				submittedAt: formInstance.submittedAt,
				updatedAt: formInstance.updatedAt,
				createdAt: formInstance.createdAt,
				data: formInstance.data,
			})
			.from(formInstance)
			.where(where)
			.orderBy(desc(formInstance.updatedAt))
			.limit(pageSize)
			.offset((page - 1) * pageSize),
		db.$count(db.select().from(formInstance).where(where)),
	]);

	return { records, total, page, pageSize };
}
