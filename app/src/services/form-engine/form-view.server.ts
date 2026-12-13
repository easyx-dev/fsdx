/**
 * 命名视图：保存筛选条件 + 视图类型 + 列配置
 *
 * 视图是「灵活定制」的落点之一：同一份数据可以有多个入口（本月待审、我的部门、
 * 金额超阈值），避免用户每次进入都要重配筛选。
 */

import { formQuerySchema, type JsonValue } from "@fsdx/form-engine/schema";
import { and, asc, eq, isNull, ne } from "drizzle-orm";
import { db } from "#/db/index";
import { formDataView } from "#/db/schema";

/** 视图记录 */
export type FormDataViewRecord = typeof formDataView.$inferSelect;

/** 列表（默认视图排前） */
export async function listFormDataViews(
	definitionId: string,
): Promise<FormDataViewRecord[]> {
	return db
		.select()
		.from(formDataView)
		.where(
			and(
				eq(formDataView.definitionId, definitionId),
				isNull(formDataView.deletedAt),
			),
		)
		.orderBy(asc(formDataView.name));
}

/** 取默认视图（没有则返回第一条） */
/** 新建/更新视图；设为默认时自动清掉同表单其它默认标记 */
export async function saveFormDataView(input: {
	id?: string;
	definitionId: string;
	name: string;
	viewType: FormDataViewRecord["viewType"];
	query: FormDataViewRecord["query"];
	viewConfig?: Record<string, JsonValue>;
	isDefault?: boolean;
	createdBy?: string | null;
}): Promise<FormDataViewRecord> {
	// 查询 AST 以 jsonb 存库，写入前必须校验结构
	formQuerySchema.parse(input.query);

	if (input.id) {
		const [updated] = await db
			.update(formDataView)
			.set({
				name: input.name,
				viewType: input.viewType,
				query: input.query,
				viewConfig: input.viewConfig,
				isDefault: input.isDefault ?? false,
				updatedAt: new Date(),
			})
			.where(eq(formDataView.id, input.id))
			.returning();
		if (!updated) throw new Error("视图不存在");
		if (updated.isDefault)
			await clearOtherDefaults(input.definitionId, updated.id);
		return updated;
	}

	const [created] = await db
		.insert(formDataView)
		.values({
			definitionId: input.definitionId,
			name: input.name,
			viewType: input.viewType,
			query: input.query,
			viewConfig: input.viewConfig,
			isDefault: input.isDefault ?? false,
			createdBy: input.createdBy ?? null,
		})
		.returning();
	if (created.isDefault)
		await clearOtherDefaults(input.definitionId, created.id);
	return created;
}

/** 同一表单只允许一个默认视图 */
async function clearOtherDefaults(
	definitionId: string,
	keepId: string,
): Promise<void> {
	await db
		.update(formDataView)
		.set({ isDefault: false })
		.where(
			and(
				eq(formDataView.definitionId, definitionId),
				eq(formDataView.isDefault, true),
				ne(formDataView.id, keepId),
			),
		);
}

/** 软删除 */
export async function deleteFormDataView(id: string): Promise<boolean> {
	await db
		.update(formDataView)
		.set({ deletedAt: new Date() })
		.where(eq(formDataView.id, id));
	return true;
}
