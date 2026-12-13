/**
 * 表单 schema 门禁：结构 / 语义校验与 lint 选项构建
 *
 * 保存草稿只要求结构可解析；发布、AI 候选校验都走语义 lint。跨表单引用校验需要
 * 「全量定义编码 → schema」映射，这里统一构建一次，避免定义门禁与 AI 对话各查一遍。
 */

import {
	type FormSchema,
	formatIssuesForAi,
	hasBlockingIssue,
	type LintOptions,
	lintFormSchema,
	parseFormSchema,
} from "@fsdx/form-engine/schema";
import { eq, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	formDefinition,
	formDefinitionDraft,
	formDefinitionVersion,
} from "#/db/schema";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import { KNOWN_REFERENCE_SOURCES } from "./form-engine.constants";

/** 编码 → schema 映射：已发布版本优先，未发布取草稿 */
async function loadSchemaResolver(): Promise<
	(code: string) => FormSchema | undefined
> {
	const schemaColumn = sql<FormSchema | null>`coalesce(${formDefinitionVersion.schema}, ${formDefinitionDraft.schema})`;
	const rows = await db
		.select({ code: formDefinition.code, schema: schemaColumn })
		.from(formDefinition)
		.leftJoin(
			formDefinitionVersion,
			eq(formDefinition.publishedVersionId, formDefinitionVersion.id),
		)
		.leftJoin(
			formDefinitionDraft,
			eq(formDefinitionDraft.definitionId, formDefinition.id),
		)
		.where(notDeleted(formDefinition.deletedAt));
	const table = new Map<string, FormSchema>();
	for (const row of rows) {
		if (row.schema) table.set(row.code, row.schema);
	}
	return (code) => table.get(code);
}

/** lint 选项：AI 生成阶段尚无自身编码，故 selfCode 可选 */
export async function buildFormLintOptions(
	selfCode?: string,
): Promise<LintOptions> {
	return {
		knownReferenceSources: KNOWN_REFERENCE_SOURCES,
		resolveFormSchema: await loadSchemaResolver(),
		formCode: selfCode,
	};
}

/** 结构校验：草稿保存与 AI 应用补丁的前置门禁 */
export function assertFormSchemaStructure(schema: FormSchema): FormSchema {
	const parsed = parseFormSchema(schema);
	if (!parsed.ok) {
		throw new Error(
			`表单定义不合法：\n${parsed.issues
				.map((issue) => `${issue.path || "根节点"}：${issue.message}`)
				.join("\n")}`,
		);
	}
	return parsed.schema;
}

/** 语义门禁：结构 + lint，发布前调用 */
export async function assertFormSchemaValid(
	schema: FormSchema,
	selfCode?: string,
): Promise<FormSchema> {
	const parsed = assertFormSchemaStructure(schema);
	const issues = lintFormSchema(parsed, await buildFormLintOptions(selfCode));
	if (hasBlockingIssue(issues)) {
		throw new Error(`表单定义存在语义问题：\n${formatIssuesForAi(issues)}`);
	}
	return parsed;
}

/** 单据编号规则与字段声明的一致性：serial.fieldKey 必须存在 */
export function assertSerialFieldConsistency(schema: FormSchema): void {
	const fieldKey = schema.serial?.fieldKey;
	if (!fieldKey) return;
	const exists = schema.fields.some((field) => field.key === fieldKey);
	if (!exists) {
		throw new Error(`单据编号字段「${fieldKey}」不存在`);
	}
}
