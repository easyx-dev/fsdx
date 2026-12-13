/**
 * 表单定义版本生命周期：保存草稿 / 发布 / 下架 / 版本切换 / 版本列表
 *
 * 单份可变草稿（定义表 unique 约束）反复覆盖；发布才把内容固化为不可变版本。
 * 草稿版本号始终是「当前发布号 + 1」，所有写入路径共用同一规则与同一个 upsert。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { and, desc, eq } from "drizzle-orm";
import { db, type Tx, withTransaction } from "#/db/index";
import {
	type FormDefinitionVersionSource,
	formDefinition,
	formDefinitionDraft,
	formDefinitionVersion,
} from "#/db/schema";
import {
	assertFormDefinitionExists,
	type FormDefinitionRecord,
	type FormDefinitionVersionRecord,
	getFormDefinition,
} from "./form-definition.server";
import {
	assertFormSchemaStructure,
	assertFormSchemaValid,
	assertSerialFieldConsistency,
} from "./form-lint.server";
import { clearFormDataScopeCache } from "./form-permission.server";

/** 版本列表投影（不含 schema，避免列表下发整份 DSL） */
const versionListCols = {
	id: formDefinitionVersion.id,
	version: formDefinitionVersion.version,
	source: formDefinitionVersion.source,
	aiPrompt: formDefinitionVersion.aiPrompt,
	createdBy: formDefinitionVersion.createdBy,
	createdAt: formDefinitionVersion.createdAt,
};

/** 草稿版本号：发布号 + 1（已存在草稿时取较大值，保证单调不回退） */
function nextDraftVersion(existing: FormDefinitionRecord): number {
	return Math.max(existing.draft?.version ?? 0, existing.version + 1);
}

/** 草稿唯一写入点：单行 upsert，并刷新定义表时间戳 */
async function writeDraft(
	tx: Tx,
	input: {
		definitionId: string;
		version: number;
		baseVersion: number;
		schema: FormSchema;
		source: FormDefinitionVersionSource;
		aiPrompt: string | null;
		actorId: string | null;
	},
): Promise<void> {
	const values = {
		definitionId: input.definitionId,
		version: input.version,
		baseVersion: input.baseVersion,
		schema: input.schema,
		source: input.source,
		aiPrompt: input.aiPrompt,
		updatedBy: input.actorId,
		updatedAt: new Date(),
	};
	await tx.insert(formDefinitionDraft).values(values).onConflictDoUpdate({
		target: formDefinitionDraft.definitionId,
		set: values,
	});
	await tx
		.update(formDefinition)
		.set({ updatedAt: new Date() })
		.where(eq(formDefinition.id, input.definitionId));
}

/** 保存草稿：唯一一份，反复覆盖；只做结构校验 */
export async function saveFormDraft(
	input: { id: string; schema: FormSchema; aiPrompt?: string },
	actorId: string | null,
): Promise<FormDefinitionRecord> {
	const existing = await assertFormDefinitionExists(input.id);
	const schema = assertFormSchemaStructure(input.schema);
	const aiPrompt =
		input.aiPrompt === undefined
			? (existing.draft?.aiPrompt ?? null)
			: input.aiPrompt || null;

	await withTransaction((tx) =>
		writeDraft(tx, {
			definitionId: input.id,
			version: nextDraftVersion(existing),
			baseVersion: existing.publishedVersion?.version ?? 0,
			schema,
			source: aiPrompt ? "ai" : "manual",
			aiPrompt,
			actorId,
		}),
	);

	return (await getFormDefinition(input.id)) as FormDefinitionRecord;
}

/**
 * 发布：把草稿（或画布传入的 schema）固化为不可变版本并上线
 * 内容与当前发布版本一致且已发布时不产生新版本，只重新上线并丢弃草稿。
 */
export async function publishFormDefinition(
	input: { id: string; schema?: FormSchema; aiPrompt?: string },
	actorId: string | null,
): Promise<FormDefinitionRecord> {
	const existing = await assertFormDefinitionExists(input.id);
	const candidate =
		input.schema ?? existing.draft?.schema ?? existing.publishedVersion?.schema;
	if (!candidate) throw new Error("表单还没有可发布的草稿");
	const schema = await assertFormSchemaValid(candidate, existing.code);
	assertSerialFieldConsistency(schema);

	const aiPrompt =
		input.aiPrompt === undefined
			? (existing.draft?.aiPrompt ?? null)
			: input.aiPrompt || null;
	const source: FormDefinitionVersionSource = aiPrompt ? "ai" : "manual";
	const published = existing.publishedVersion;
	const unchanged =
		published !== null &&
		stableStringify(published.schema) === stableStringify(schema);

	if (unchanged) {
		await withTransaction(async (tx) => {
			await tx
				.delete(formDefinitionDraft)
				.where(eq(formDefinitionDraft.definitionId, input.id));
			await tx
				.update(formDefinition)
				.set({ isPublished: true, updatedAt: new Date() })
				.where(eq(formDefinition.id, input.id));
		});
		return (await getFormDefinition(input.id)) as FormDefinitionRecord;
	}

	await withTransaction(async (tx) => {
		const [row] = await tx
			.insert(formDefinitionVersion)
			.values({
				definitionId: input.id,
				version: nextDraftVersion(existing),
				schema,
				source,
				aiPrompt,
				createdBy: actorId,
			})
			.returning({ id: formDefinitionVersion.id });
		await tx
			.update(formDefinition)
			.set({
				publishedVersionId: row.id,
				isPublished: true,
				updatedAt: new Date(),
			})
			.where(eq(formDefinition.id, input.id));
		await tx
			.delete(formDefinitionDraft)
			.where(eq(formDefinitionDraft.definitionId, input.id));
	});
	await clearFormDataScopeCache();
	return (await getFormDefinition(input.id)) as FormDefinitionRecord;
}

/** 下架：只影响员工侧可见性，保留发布版本与草稿 */
export async function unpublishFormDefinition(
	id: string,
): Promise<FormDefinitionRecord> {
	await assertFormDefinitionExists(id);
	await db
		.update(formDefinition)
		.set({ isPublished: false, updatedAt: new Date() })
		.where(eq(formDefinition.id, id));
	return (await getFormDefinition(id)) as FormDefinitionRecord;
}

/**
 * 版本切换：把指定发布版本载入为草稿（不直接改线上）
 * 切换到当前发布版本等于丢弃草稿、恢复当前发布内容。
 */
export async function switchFormDefinitionVersion(
	input: { id: string; version: number },
	actorId: string | null,
): Promise<FormDefinitionRecord> {
	const existing = await assertFormDefinitionExists(input.id);
	const [target] = await db
		.select({
			version: formDefinitionVersion.version,
			schema: formDefinitionVersion.schema,
		})
		.from(formDefinitionVersion)
		.where(
			and(
				eq(formDefinitionVersion.definitionId, input.id),
				eq(formDefinitionVersion.version, input.version),
			),
		)
		.limit(1);
	if (!target) throw new Error(`版本 v${input.version} 不存在`);

	if (target.version === existing.version) {
		await withTransaction(async (tx) => {
			await tx
				.delete(formDefinitionDraft)
				.where(eq(formDefinitionDraft.definitionId, input.id));
			await tx
				.update(formDefinition)
				.set({ updatedAt: new Date() })
				.where(eq(formDefinition.id, input.id));
		});
	} else {
		await withTransaction((tx) =>
			writeDraft(tx, {
				definitionId: input.id,
				version: nextDraftVersion(existing),
				baseVersion: target.version,
				schema: target.schema,
				source: "manual",
				aiPrompt: null,
				actorId,
			}),
		);
	}

	return (await getFormDefinition(input.id)) as FormDefinitionRecord;
}

/** 版本列表：草稿不在表里，这里天然只有发布版本 */
export async function listFormDefinitionVersions(
	definitionId: string,
): Promise<FormDefinitionVersionRecord[]> {
	return db
		.select(versionListCols)
		.from(formDefinitionVersion)
		.where(eq(formDefinitionVersion.definitionId, definitionId))
		.orderBy(desc(formDefinitionVersion.version));
}

/** 稳定序列化：比较两份 schema 是否内容一致（忽略对象 key 顺序） */
function stableStringify(value: unknown): string {
	if (Array.isArray(value)) {
		return `[${value.map(stableStringify).join(",")}]`;
	}
	if (value && typeof value === "object") {
		const record = value as Record<string, unknown>;
		const entries = Object.entries(record).sort(([left], [right]) =>
			left.localeCompare(right),
		);
		return `{${entries
			.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
			.join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}
