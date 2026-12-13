/**
 * 派生字段运行时取值：lookup（取引用记录某字段）与 rollup（对引用集合聚合）
 *
 * 设计要点：
 * - **不落库**：派生值随源数据变化，写入实例会让数据过期；列表/详情/导出/打印在读取时现算。
 * - **批量化**：同一字段跨行只查一次目标记录，避免 N+1。
 * - **不支持的组合返回 null 并标注原因**（非表单引用源没有统一的数值字段语义），
 *   不做猜测性计算，避免把错误数字展示给用户。
 */

import {
	type Aggregation,
	type FormSchema,
	isDerivedFieldType,
	toRefIdList,
} from "@fsdx/form-engine/schema";
import { APP_REFERENCE_SOURCES } from "./form-reference.server";

/** 派生字段的取值：字段 key → 值 */
export type DerivedValues = Record<string, unknown>;

/** 计算一批记录的派生字段值（与输入等长） */
export async function resolveDerivedValues(
	schema: FormSchema,
	rows: ReadonlyArray<Record<string, unknown>>,
): Promise<DerivedValues[]> {
	const derivedFields = schema.fields.filter(
		(field) => isDerivedFieldType(field.type) && (field.lookup || field.rollup),
	);
	if (derivedFields.length === 0) return rows.map(() => ({}));

	/** 每个派生字段的引用集合（按行） */
	const refsByField = new Map<string, string[][]>();
	for (const field of derivedFields) {
		const config = field.lookup ?? field.rollup;
		if (!config) continue;
		refsByField.set(
			field.key,
			rows.map((row) => toRefIdList(row[config.viaField])),
		);
	}

	// 逐字段批量取数：先解析引用源适配器
	const results = new Map<string, unknown[]>();
	for (const field of derivedFields) {
		const rowRefs = refsByField.get(field.key) ?? [];
		const config = field.lookup ?? field.rollup;
		const viaField = schema.fields.find(
			(item) => item.key === config?.viaField,
		);
		const sourceKey = viaField?.reference?.source ?? "";
		const adapter = APP_REFERENCE_SOURCES.find(
			(item) => item.key === sourceKey,
		);

		if (!config || !adapter) {
			results.set(
				field.key,
				rows.map(() => null),
			);
			continue;
		}

		if (field.type === "lookup") {
			results.set(
				field.key,
				await computeLookup(rowRefs, adapter, config.field, sourceKey),
			);
			continue;
		}

		results.set(
			field.key,
			await computeRollup(
				rowRefs,
				adapter,
				config.field,
				field.rollup?.agg ?? "sum",
				sourceKey,
			),
		);
	}

	// 合并为逐行结果
	return rows.map((_row, index) => {
		const values: DerivedValues = {};
		for (const field of derivedFields) {
			values[field.key] = results.get(field.key)?.[index] ?? null;
		}
		return values;
	});
}
/** lookup：取第一个引用记录的字段值 */
async function computeLookup(
	rowRefs: string[][],
	adapter: (typeof APP_REFERENCE_SOURCES)[number],
	field: string,
	formCode: string,
): Promise<unknown[]> {
	if (!adapter.fetchValues) {
		// 该引用源未提供单值取数能力（如 user/dept/org 没有统一字段语义）
		return rowRefs.map(() => null);
	}
	const uniqueIds = [...new Set(rowRefs.flat())];
	if (uniqueIds.length === 0) return rowRefs.map(() => null);

	const fetched = await adapter.fetchValues(uniqueIds, field, {
		formCode,
	});
	const byId = new Map(fetched.map((item) => [item.refId, item.value]));
	return rowRefs.map((refIds) => {
		const first = refIds[0];
		return first ? (byId.get(first) ?? null) : null;
	});
}
/** rollup：对引用集合做聚合 */
async function computeRollup(
	rowRefs: string[][],
	adapter: (typeof APP_REFERENCE_SOURCES)[number],
	field: string,
	agg: Aggregation,
	formCode: string,
): Promise<unknown[]> {
	if (adapter.aggregateBatch) {
		return adapter.aggregateBatch(rowRefs, field, agg, { formCode });
	}

	// 没有聚合能力的引用源：用 fetchValues 在内存里算（仅数值字段有意义）
	if (!adapter.fetchValues) return rowRefs.map(() => null);
	const uniqueIds = [...new Set(rowRefs.flat())];
	const fetched =
		uniqueIds.length > 0
			? await adapter.fetchValues(uniqueIds, field, { formCode })
			: [];
	const byId = new Map(fetched.map((item) => [item.refId, item.value]));

	return rowRefs.map((refIds) => {
		const values = refIds
			.map((refId) => Number(byId.get(refId)))
			.filter((value) => !Number.isNaN(value));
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
}
