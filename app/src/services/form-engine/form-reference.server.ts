/**
 * 引用源实现：user / dept / org / form
 *
 * 引擎只持有不透明 refId，目标表结构全部封装在这里——因此本文件是唯一需要了解
 * 「用户表用什么主键、部门是否有软删、表单实例怎么取标题」的地方。
 *
 * form 源的跨表汇总（rollup）支持 sum/avg/count/min/max；user/dept/org 目标表
 * 没有统一的数值字段语义，故不提供聚合（listFields 只声明可用于展示的字段）。
 */

import type {
	Aggregation,
	ReferenceSource,
	RefOption,
	RefSearchParams,
} from "@fsdx/form-engine/schema";
import { and, desc, eq, ilike, inArray, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import {
	clientDept,
	clientOrg,
	clientUser,
	formDefinition,
	formInstance,
} from "#/db/schema";

/** 单次批量查询的 id 上限：避免超长 IN 列表 */
const MAX_BATCH = 500;

/** 分块查询 */
function chunk<T>(list: readonly T[], size = MAX_BATCH): T[][] {
	const out: T[][] = [];
	for (let index = 0; index < list.length; index += size) {
		out.push(list.slice(index, index + size));
	}
	return out;
}

/** 用户源：refId 即 client_user.id */
const userSource: ReferenceSource = {
	key: "user",
	label: "用户",
	resolveLabels: async (refIds) => {
		const rows: RefOption[] = [];
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const found = await db
				.select({
					refId: clientUser.id,
					label: clientUser.username,
				})
				.from(clientUser)
				.where(inArray(clientUser.id, [...part]));
			rows.push(...found);
		}
		return rows;
	},
	search: async ({ keyword, page, pageSize }: RefSearchParams) => {
		const rows = await db
			.select({ refId: clientUser.id, label: clientUser.username })
			.from(clientUser)
			.where(
				and(
					isNull(clientUser.deletedAt),
					ilike(clientUser.username, `%${keyword}%`),
				),
			)
			.orderBy(clientUser.username)
			.limit(pageSize)
			.offset((page - 1) * pageSize);
		return rows;
	},
	validateIds: async (refIds) => {
		const found = new Set<string>();
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const rows = await db
				.select({ id: clientUser.id })
				.from(clientUser)
				.where(
					and(inArray(clientUser.id, [...part]), isNull(clientUser.deletedAt)),
				);
			for (const row of rows) found.add(row.id);
		}
		return refIds
			.filter((refId) => !found.has(refId))
			.map((refId) => ({
				refId,
				code: "not_found",
				message: `用户 ${refId} 不存在或已删除`,
			}));
	},
	listFields: async () => [
		{ key: "username", label: "用户名" },
		{ key: "email", label: "邮箱" },
	],
};

/** 部门源：refId 即 client_dept.id */
const deptSource: ReferenceSource = {
	key: "dept",
	label: "部门",
	resolveLabels: async (refIds) => {
		const rows: RefOption[] = [];
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const found = await db
				.select({ refId: clientDept.id, label: clientDept.name })
				.from(clientDept)
				.where(inArray(clientDept.id, [...part]));
			rows.push(...found);
		}
		return rows;
	},
	search: async ({ keyword, page, pageSize }) => {
		return db
			.select({ refId: clientDept.id, label: clientDept.name })
			.from(clientDept)
			.where(
				and(
					isNull(clientDept.deletedAt),
					ilike(clientDept.name, `%${keyword}%`),
				),
			)
			.orderBy(clientDept.name)
			.limit(pageSize)
			.offset((page - 1) * pageSize);
	},
	validateIds: async (refIds) => {
		const found = new Set<string>();
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const rows = await db
				.select({ id: clientDept.id })
				.from(clientDept)
				.where(
					and(inArray(clientDept.id, [...part]), isNull(clientDept.deletedAt)),
				);
			for (const row of rows) found.add(row.id);
		}
		return refIds
			.filter((refId) => !found.has(refId))
			.map((refId) => ({
				refId,
				code: "not_found",
				message: `部门 ${refId} 不存在或已删除`,
			}));
	},
	listFields: async () => [{ key: "name", label: "部门名称" }],
};

/** 组织源：refId 即 client_org.id */
const orgSource: ReferenceSource = {
	key: "org",
	label: "组织",
	resolveLabels: async (refIds) => {
		const rows: RefOption[] = [];
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const found = await db
				.select({ refId: clientOrg.id, label: clientOrg.name })
				.from(clientOrg)
				.where(inArray(clientOrg.id, [...part]));
			rows.push(...found);
		}
		return rows;
	},
	search: async ({ keyword, page, pageSize }) => {
		return db
			.select({ refId: clientOrg.id, label: clientOrg.name })
			.from(clientOrg)
			.where(
				and(isNull(clientOrg.deletedAt), ilike(clientOrg.name, `%${keyword}%`)),
			)
			.orderBy(clientOrg.name)
			.limit(pageSize)
			.offset((page - 1) * pageSize);
	},
	validateIds: async (refIds) => {
		const found = new Set<string>();
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const rows = await db
				.select({ id: clientOrg.id })
				.from(clientOrg)
				.where(
					and(inArray(clientOrg.id, [...part]), isNull(clientOrg.deletedAt)),
				);
			for (const row of rows) found.add(row.id);
		}
		return refIds
			.filter((refId) => !found.has(refId))
			.map((refId) => ({
				refId,
				code: "not_found",
				message: `组织 ${refId} 不存在或已删除`,
			}));
	},
	listFields: async () => [{ key: "name", label: "组织名称" }],
};

/**
 * 自定义表单源：refId 即 form_instance.id
 * 标签取目标表单声明的 titleFieldKey，未声明时退化为实例 id 前 8 位。
 */
const formSource: ReferenceSource = {
	key: "form",
	label: "表单记录",
	resolveLabels: async (refIds) => {
		const rows: RefOption[] = [];
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const found = await db
				.select({
					refId: formInstance.id,
					data: formInstance.data,
					schemaSnapshot: formInstance.schemaSnapshot,
				})
				.from(formInstance)
				.where(inArray(formInstance.id, [...part]));
			for (const row of found) {
				const titleKey = row.schemaSnapshot?.titleFieldKey;
				const raw = titleKey ? row.data?.[titleKey] : undefined;
				const label =
					typeof raw === "string" && raw ? raw : row.refId.slice(0, 8);
				rows.push({ refId: row.refId, label });
			}
		}
		return rows;
	},
	search: async ({ keyword, page, pageSize, formCode }) => {
		if (!formCode) return [];
		const [definition] = await db
			.select({ id: formDefinition.id })
			.from(formDefinition)
			.where(
				and(
					eq(formDefinition.code, formCode),
					isNull(formDefinition.deletedAt),
				),
			)
			.limit(1);
		if (!definition) return [];

		// 标题字段在不同定义版本间可能不同，故先取一批再在内存里按关键词过滤
		const found = await db
			.select({
				refId: formInstance.id,
				data: formInstance.data,
				schemaSnapshot: formInstance.schemaSnapshot,
			})
			.from(formInstance)
			.where(
				and(
					isNull(formInstance.deletedAt),
					inArray(formInstance.status, ["submitted", "approved"]),
					eq(formInstance.definitionId, definition.id),
				),
			)
			.orderBy(desc(formInstance.createdAt))
			.limit(pageSize * 5)
			.offset((page - 1) * pageSize);
		return found
			.map((row) => {
				const titleKey = row.schemaSnapshot?.titleFieldKey;
				const raw = titleKey ? row.data?.[titleKey] : undefined;
				const label =
					typeof raw === "string" && raw ? raw : row.refId.slice(0, 8);
				return { refId: row.refId, label };
			})
			.filter((option) => option.label.includes(keyword))
			.slice(0, pageSize);
	},
	validateIds: async (refIds) => {
		const found = new Set<string>();
		for (const part of chunk(refIds)) {
			if (part.length === 0) continue;
			const rows = await db
				.select({ id: formInstance.id })
				.from(formInstance)
				.where(
					and(
						inArray(formInstance.id, [...part]),
						isNull(formInstance.deletedAt),
					),
				);
			for (const row of rows) found.add(row.id);
		}
		return refIds
			.filter((refId) => !found.has(refId))
			.map((refId) => ({
				refId,
				code: "not_found",
				message: `表单记录 ${refId} 不存在或已删除`,
			}));
	},
	listFields: async () => [],
	/** 批量取目标记录的某字段值（lookup 用） */
	fetchValues: async (refIds, field) => {
		if (refIds.length === 0) return [];
		const records = await db
			.select({ id: formInstance.id, data: formInstance.data })
			.from(formInstance)
			.where(
				and(
					inArray(formInstance.id, [...refIds]),
					isNull(formInstance.deletedAt),
				),
			);
		return records.map((record) => ({
			refId: record.id,
			value: record.data?.[field] ?? null,
		}));
	},
	/**
	 * 批量聚合：对每行引用集合取目标字段做聚合
	 * 只支持数值字段的 sum/avg/min/max 与任意字段的 count
	 */
	aggregateBatch: async (rows, field, agg: Aggregation) => {
		const allIds = [...new Set(rows.flat())];
		if (allIds.length === 0) return rows.map(() => null);

		const records = await db
			.select({ id: formInstance.id, data: formInstance.data })
			.from(formInstance)
			.where(
				and(inArray(formInstance.id, allIds), isNull(formInstance.deletedAt)),
			);
		const valueById = new Map<string, number>();
		for (const record of records) {
			const raw = record.data?.[field];
			const num = typeof raw === "number" ? raw : Number(raw);
			valueById.set(record.id, Number.isNaN(num) ? Number.NaN : num);
		}

		return rows.map((refIds) => {
			const values = refIds
				.map((refId) => valueById.get(refId))
				.filter(
					(value): value is number =>
						value !== undefined && !Number.isNaN(value),
				);
			if (agg === "count") return refIds.length;
			if (values.length === 0) return null;
			switch (agg) {
				case "sum":
					return values.reduce((sum, value) => sum + value, 0);
				case "avg":
					return values.reduce((sum, value) => sum + value, 0) / values.length;
				case "min":
					return Math.min(...values);
				case "max":
					return Math.max(...values);
				default:
					return null;
			}
		});
	},
};

/** app 侧注册的全部引用源 */
export const APP_REFERENCE_SOURCES: readonly ReferenceSource[] = [
	userSource,
	deptSource,
	orgSource,
	formSource,
];

/** 校验引用 id（供实例提交复校验与 SFn 复用） */
export async function validateReferences(
	source: string,
	refIds: readonly string[],
	ctx: { formCode?: string } = {},
): Promise<Array<{ refId: string; message: string }>> {
	const adapter = APP_REFERENCE_SOURCES.find((item) => item.key === source);
	if (!adapter?.validateIds) return [];
	const issues = await adapter.validateIds(refIds, ctx);
	return issues.map((issue) => ({
		refId: issue.refId,
		message: issue.message,
	}));
}

/** 解析引用标签 */
export async function resolveReferenceLabels(
	source: string,
	refIds: readonly string[],
	ctx: { formCode?: string } = {},
): Promise<RefOption[]> {
	const adapter = APP_REFERENCE_SOURCES.find((item) => item.key === source);
	if (!adapter?.resolveLabels)
		return refIds.map((refId) => ({ refId, label: refId }));
	return adapter.resolveLabels(refIds, ctx);
}
