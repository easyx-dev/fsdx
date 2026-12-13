/**
 * 表单定义聚合：元数据 + 发布版本 + 草稿的读取，以及定义级 CRUD
 *
 * 版本生命周期（保存草稿 / 发布 / 切换）在 `form-version.server.ts`；schema 门禁在
 * `form-lint.server.ts`。定义表只存元数据与发布指针，schema / 版本号从发布版本派生。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { db, withTransaction } from "#/db/index";
import {
	type FormDefinitionVersionSource,
	formDefinition,
	formDefinitionDraft,
	formDefinitionVersion,
	formInstance,
} from "#/db/schema";
import {
	buildSortClause,
	executePaginatedQuery,
	notDeleted,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import {
	assertFormSchemaValid,
	assertSerialFieldConsistency,
} from "./form-lint.server";

/** 已发布版本 */
export interface FormDefinitionPublishedVersion {
	id: string;
	version: number;
	schema: FormSchema;
	source: FormDefinitionVersionSource;
	aiPrompt: string | null;
	createdBy: string | null;
	createdAt: Date;
}

/** 单草稿 */
export interface FormDefinitionDraftRecord {
	id: string;
	version: number;
	baseVersion: number;
	schema: FormSchema;
	source: FormDefinitionVersionSource;
	aiPrompt: string | null;
	updatedBy: string | null;
	updatedAt: Date;
	createdAt: Date;
}

/**
 * 表单定义聚合：元数据 + 发布版本 + 草稿
 * schema / version 为派生只读字段，便于现有渲染与校验代码复用（未发布时取草稿 schema、version=0）。
 */
export interface FormDefinitionRecord {
	id: string;
	code: string;
	name: string;
	description: string | null;
	publishedVersionId: string | null;
	isPublished: boolean;
	sortOrder: number;
	createdAt: Date;
	updatedAt: Date;
	publishedVersion: FormDefinitionPublishedVersion | null;
	draft: FormDefinitionDraftRecord | null;
	schema: FormSchema;
	version: number;
}

/** 版本记录（发布版本表本身就是版本列表） */
export interface FormDefinitionVersionRecord {
	id: string;
	version: number;
	source: FormDefinitionVersionSource;
	aiPrompt: string | null;
	createdBy: string | null;
	createdAt: Date;
}

const definitionMetaCols = {
	id: formDefinition.id,
	code: formDefinition.code,
	name: formDefinition.name,
	description: formDefinition.description,
	publishedVersionId: formDefinition.publishedVersionId,
	isPublished: formDefinition.isPublished,
	sortOrder: formDefinition.sortOrder,
	createdAt: formDefinition.createdAt,
	updatedAt: formDefinition.updatedAt,
};

const versionCols = {
	id: formDefinitionVersion.id,
	version: formDefinitionVersion.version,
	schema: formDefinitionVersion.schema,
	source: formDefinitionVersion.source,
	aiPrompt: formDefinitionVersion.aiPrompt,
	createdBy: formDefinitionVersion.createdBy,
	createdAt: formDefinitionVersion.createdAt,
};

const draftCols = {
	id: formDefinitionDraft.id,
	version: formDefinitionDraft.version,
	baseVersion: formDefinitionDraft.baseVersion,
	schema: formDefinitionDraft.schema,
	source: formDefinitionDraft.source,
	aiPrompt: formDefinitionDraft.aiPrompt,
	updatedBy: formDefinitionDraft.updatedBy,
	updatedAt: formDefinitionDraft.updatedAt,
	createdAt: formDefinitionDraft.createdAt,
};

/** 元数据列投影的类型 */
interface DefinitionMeta {
	id: string;
	code: string;
	name: string;
	description: string | null;
	publishedVersionId: string | null;
	isPublished: boolean;
	sortOrder: number;
	createdAt: Date;
	updatedAt: Date;
}

/** 把元数据 + 发布版本 + 草稿组装为聚合记录 */
async function buildDefinitionRecord(
	meta: DefinitionMeta,
): Promise<FormDefinitionRecord> {
	const [publishedVersion, draft] = await Promise.all([
		meta.publishedVersionId
			? db
					.select(versionCols)
					.from(formDefinitionVersion)
					.where(eq(formDefinitionVersion.id, meta.publishedVersionId))
					.limit(1)
					.then((rows) => rows[0] ?? null)
			: Promise.resolve(null),
		db
			.select(draftCols)
			.from(formDefinitionDraft)
			.where(eq(formDefinitionDraft.definitionId, meta.id))
			.limit(1)
			.then((rows) => rows[0] ?? null),
	]);
	const schema = publishedVersion?.schema ?? draft?.schema;
	if (!schema) throw new Error("表单定义缺少发布版本与草稿");
	return {
		...meta,
		publishedVersion: publishedVersion ?? null,
		draft: draft ?? null,
		schema,
		version: publishedVersion?.version ?? 0,
	};
}

/** 表单定义列表：仅元数据 + 发布号 + 草稿标记，不下发 schema */
export async function listFormDefinitions(params: {
	keyword?: string;
	page?: number;
	pageSize?: number;
	sort?: "createdAt" | "updatedAt" | "name" | "sortOrder";
	sortOrder?: "ascend" | "descend";
}) {
	const page = params.page ?? 1;
	const pageSize = params.pageSize ?? 20;
	const keyword = params.keyword?.trim();

	const where = keyword
		? and(
				notDeleted(formDefinition.deletedAt),
				sql`(${formDefinition.code} ilike ${`%${keyword}%`} or ${formDefinition.name} ilike ${`%${keyword}%`})`,
			)
		: notDeleted(formDefinition.deletedAt);

	const direction = buildSortClause(
		{
			createdAt: formDefinition.createdAt,
			updatedAt: formDefinition.updatedAt,
			name: formDefinition.name,
			sortOrder: formDefinition.sortOrder,
		},
		params.sort,
		params.sortOrder,
		"sortOrder",
	);

	const selectCols = {
		...definitionMetaCols,
		version: sql<number>`coalesce(${formDefinitionVersion.version}, 0)`,
		hasDraft: sql<boolean>`(${formDefinitionDraft.id} is not null)`,
		draftBaseVersion: formDefinitionDraft.baseVersion,
		draftUpdatedAt: formDefinitionDraft.updatedAt,
	};

	return executePaginatedQuery(
		db
			.select(selectCols)
			.from(formDefinition)
			.leftJoin(
				formDefinitionVersion,
				eq(formDefinition.publishedVersionId, formDefinitionVersion.id),
			)
			.leftJoin(
				formDefinitionDraft,
				eq(formDefinitionDraft.definitionId, formDefinition.id),
			)
			.where(where)
			.orderBy(direction)
			.limit(pageSize)
			.offset(paginationOffset(page, pageSize)),
		db.$count(db.select().from(formDefinition).where(where)),
		page,
		pageSize,
	);
}

/** 取单个表单定义（含发布版本与草稿） */
export async function getFormDefinition(
	id: string,
): Promise<FormDefinitionRecord | null> {
	const [meta] = await db
		.select(definitionMetaCols)
		.from(formDefinition)
		.where(and(eq(formDefinition.id, id), notDeleted(formDefinition.deletedAt)))
		.limit(1);
	return meta ? buildDefinitionRecord(meta) : null;
}

/** 断言定义存在，返回聚合记录 */
export async function assertFormDefinitionExists(
	id: string,
): Promise<FormDefinitionRecord> {
	const record = await getFormDefinition(id);
	if (!record) throw new Error("表单不存在或已删除");
	return record;
}

/** 编码唯一性校验（软删后可复用） */
async function assertCodeAvailable(code: string): Promise<void> {
	const [conflict] = await db
		.select({ id: formDefinition.id })
		.from(formDefinition)
		.where(
			and(eq(formDefinition.code, code), notDeleted(formDefinition.deletedAt)),
		)
		.limit(1);
	if (conflict) throw new Error(`表单编码「${code}」已存在`);
}

/** 新建表单定义：仅落元数据 + 初始草稿（v1），不产生发布版本 */
export async function createFormDefinition(
	input: {
		code: string;
		name: string;
		description?: string;
		schema: FormSchema;
		sortOrder?: number;
	},
	actorId: string | null,
): Promise<FormDefinitionRecord> {
	await assertCodeAvailable(input.code);
	const schema = await assertFormSchemaValid(input.schema, input.code);
	assertSerialFieldConsistency(schema);

	const created = await withTransaction(async (tx) => {
		const [definition] = await tx
			.insert(formDefinition)
			.values({
				code: input.code,
				name: input.name,
				description: input.description,
				sortOrder: input.sortOrder ?? 0,
				isPublished: false,
			})
			.returning({ id: formDefinition.id });
		await tx.insert(formDefinitionDraft).values({
			definitionId: definition.id,
			version: 1,
			baseVersion: 0,
			schema,
			source: "manual",
			updatedBy: actorId,
		});
		return definition;
	});

	return (await getFormDefinition(created.id)) as FormDefinitionRecord;
}

/** 更新表单定义元数据（名称 / 说明 / 排序），不触碰版本与草稿 */
export async function updateFormDefinitionMetadata(input: {
	id: string;
	name?: string;
	description?: string | null;
	sortOrder?: number;
}): Promise<FormDefinitionRecord> {
	const existing = await assertFormDefinitionExists(input.id);
	await db
		.update(formDefinition)
		.set({
			name: input.name ?? existing.name,
			description:
				input.description === undefined
					? existing.description
					: input.description,
			sortOrder: input.sortOrder ?? existing.sortOrder,
			updatedAt: new Date(),
		})
		.where(eq(formDefinition.id, input.id));
	return (await getFormDefinition(input.id)) as FormDefinitionRecord;
}

/** 删除表单定义：存在未删除实例时拒绝；草稿一并清理 */
export async function deleteFormDefinition(id: string): Promise<boolean> {
	const existing = await assertFormDefinitionExists(id);

	const count = await db.$count(
		db
			.select()
			.from(formInstance)
			.where(
				and(
					eq(formInstance.definitionId, existing.id),
					isNull(formInstance.deletedAt),
				),
			),
	);
	if (count > 0) {
		throw new Error(`该表单下仍有 ${count} 条数据，请先清理后再删除`);
	}

	await withTransaction(async (tx) => {
		await tx
			.delete(formDefinitionDraft)
			.where(eq(formDefinitionDraft.definitionId, id));
		await tx
			.update(formDefinition)
			.set({ deletedAt: new Date() })
			.where(eq(formDefinition.id, id));
	});
	return true;
}

/** 按编码取表单定义（报表数据范围 / 定时自动化等按发布版读取） */
export async function getFormDefinitionByCode(
	code: string,
): Promise<FormDefinitionRecord | null> {
	const [meta] = await db
		.select(definitionMetaCols)
		.from(formDefinition)
		.where(
			and(eq(formDefinition.code, code), notDeleted(formDefinition.deletedAt)),
		)
		.limit(1);
	return meta ? buildDefinitionRecord(meta) : null;
}

/** 已发布表单清单（员工门户表单中心）：不含 schema，版本来自发布版本 */
export async function listPublishedFormDefinitions(keyword?: string) {
	const text = keyword?.trim();
	const where = text
		? and(
				notDeleted(formDefinition.deletedAt),
				eq(formDefinition.isPublished, true),
				sql`(${formDefinition.code} ilike ${`%${text}%`} or ${formDefinition.name} ilike ${`%${text}%`})`,
			)
		: and(
				notDeleted(formDefinition.deletedAt),
				eq(formDefinition.isPublished, true),
			);

	return db
		.select({
			id: formDefinition.id,
			code: formDefinition.code,
			name: formDefinition.name,
			description: formDefinition.description,
			version: sql<number>`coalesce(${formDefinitionVersion.version}, 0)`,
			sortOrder: formDefinition.sortOrder,
			updatedAt: formDefinition.updatedAt,
		})
		.from(formDefinition)
		.leftJoin(
			formDefinitionVersion,
			eq(formDefinition.publishedVersionId, formDefinitionVersion.id),
		)
		.where(where)
		.orderBy(asc(formDefinition.sortOrder), asc(formDefinition.name));
}

/** 取已发布表单定义（员工门户填写页）：未发布或已删除一律视为不存在 */
export async function getPublishedFormDefinition(
	id: string,
): Promise<FormDefinitionRecord | null> {
	const record = await getFormDefinition(id);
	if (!record?.isPublished || !record.publishedVersion) return null;
	return record;
}
