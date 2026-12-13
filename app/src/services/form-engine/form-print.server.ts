/**
 * 打印模板：CRUD 与实例渲染
 *
 * 渲染是纯函数（在 form-engine 内），这里只做数据装配：
 * 从实例的 schema 快照取字段标签与类型、从 ref_snapshot 取引用标签，
 * 因此打印结果与详情页显示口径一致，不受源数据后续变更影响。
 */

import {
	flattenFields,
	formatFieldDisplayValue,
	type JsonValue,
	type PrintNode,
	renderPrintDocument,
} from "@fsdx/form-engine/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { formPrintTemplate } from "#/db/schema";
import { resolveDerivedValues } from "./form-derived.server";
import type { FormInstanceRecord } from "./form-instance.server";

/** 模板记录 */
export type FormPrintTemplateRecord = typeof formPrintTemplate.$inferSelect;

/** 列表 */
export async function listPrintTemplates(
	definitionId: string,
): Promise<FormPrintTemplateRecord[]> {
	return db
		.select()
		.from(formPrintTemplate)
		.where(
			and(
				eq(formPrintTemplate.definitionId, definitionId),
				isNull(formPrintTemplate.deletedAt),
			),
		)
		.orderBy(asc(formPrintTemplate.name));
}

/** 新建/更新模板 */
export async function savePrintTemplate(input: {
	id?: string;
	definitionId: string;
	name: string;
	content: PrintNode;
	paperSize?: string;
	margin?: string;
	isDefault?: boolean;
}): Promise<FormPrintTemplateRecord> {
	if (input.id) {
		const [updated] = await db
			.update(formPrintTemplate)
			.set({
				name: input.name,
				content: input.content,
				paperSize: input.paperSize ?? "A4",
				margin: input.margin ?? "15mm",
				isDefault: input.isDefault ?? false,
				updatedAt: new Date(),
			})
			.where(eq(formPrintTemplate.id, input.id))
			.returning();
		if (!updated) throw new Error("打印模板不存在");
		return updated;
	}
	const [created] = await db
		.insert(formPrintTemplate)
		.values({
			definitionId: input.definitionId,
			name: input.name,
			content: input.content,
			paperSize: input.paperSize ?? "A4",
			margin: input.margin ?? "15mm",
			isDefault: input.isDefault ?? false,
		})
		.returning();
	return created;
}

/** 软删除 */
export async function deletePrintTemplate(id: string): Promise<boolean> {
	await db
		.update(formPrintTemplate)
		.set({ deletedAt: new Date() })
		.where(eq(formPrintTemplate.id, id));
	return true;
}

/**
 * 渲染实例为可打印 HTML
 *
 * refLabels 优先取实例提交时冻结的快照——打印件常作凭证，显示不应随源数据变更而变。
 */
export async function renderInstancePrintHtml(args: {
	instance: FormInstanceRecord;
	templateId?: string;
	title?: string;
}): Promise<{ html: string; templateName: string }> {
	const templates = await listPrintTemplates(args.instance.definitionId);
	const template = args.templateId
		? templates.find((item) => item.id === args.templateId)
		: (templates.find((item) => item.isDefault) ?? templates[0]);

	const fields = flattenFields(args.instance.schemaSnapshot.fields);
	const fieldLabels: Record<string, string> = {};
	const fieldTypes: Record<string, string> = {};
	for (const field of fields) {
		fieldLabels[field.key] = field.label;
		fieldTypes[field.key] = field.type;
	}

	// 快照 → refId → 标签；同时把「标签化后的值」注入 values，便于模板直接引用
	const refLabels: Record<string, string> = {};
	const [derived] = await resolveDerivedValues(args.instance.schemaSnapshot, [
		args.instance.data,
	]);
	const values: Record<string, JsonValue> = {
		...args.instance.data,
		...derived,
	} as Record<string, JsonValue>;
	const snapshot = args.instance.refSnapshot ?? {};
	for (const [path, entries] of Object.entries(snapshot)) {
		for (const entry of entries) refLabels[entry.refId] = entry.label;
		if (path.includes("[")) continue;
		const field = fields.find((item) => item.key === path);
		if (!field) continue;
		values[path] = formatFieldDisplayValue(field, args.instance.data[path], {
			refLabels,
		});
	}

	// 未配置模板时按字段清单生成默认打印件（凭证场景必须可打印，不因模板缺失而阻塞）
	const content: PrintNode = template
		? template.content
		: {
				type: "doc",
				content: [
					{
						type: "heading",
						attrs: { level: 1 },
						content: [
							{
								type: "text",
								text:
									args.title ??
									args.instance.schemaSnapshot.title ??
									"表单打印",
							},
						],
					},
					...fields
						.filter(
							(field) =>
								field.type !== "subform" &&
								field.type !== "group" &&
								field.type !== "divider",
						)
						.map(
							(field): PrintNode => ({
								type: "paragraph",
								content: [
									{
										type: "variable",
										attrs: { key: field.key, withLabel: true },
									},
								],
							}),
						),
				],
			};

	const html = renderPrintDocument(content, {
		values,
		refLabels,
		fieldLabels,
		fieldTypes: fieldTypes as never,
		title:
			args.title ??
			template?.name ??
			args.instance.schemaSnapshot.title ??
			"表单打印",
		paperSize: (template?.paperSize as "A4" | "A5" | "A3") ?? "A4",
		margin: template?.margin,
	});

	return { html, templateName: template?.name ?? "默认打印" };
}
