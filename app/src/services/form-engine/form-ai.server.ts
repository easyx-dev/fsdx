/**
 * AI 表单创作的服务端支撑：作者上下文与 AI 字段异步填充
 *
 * 对话式生成/修改的编排在 `form-ai-chat.server.ts`；lint 选项（跨表单引用校验）
 * 由 `form-lint.server.ts` 统一构建。AI 只产出候选，落库由人工确认后的保存动作完成。
 */

import {
	describeFormSchemaContract,
	describeFunctionsByCategory,
	FIELD_TYPE_GROUPS,
	flattenFields,
} from "@fsdx/form-engine/schema";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import {
	formDefinition,
	formDefinitionVersion,
	formInstance,
} from "#/db/schema";
import { completeText } from "#/shared-services/ai/ai.server";
import type { FormInstanceRecord } from "./form-instance.server";
import { APP_REFERENCE_SOURCES } from "./form-reference.server";

/** 构造作者上下文（契约 + 引用源 + 函数与字段类型清单 + few-shot 样例） */
export async function buildAuthoringContext() {
	const templates = await db
		.select({
			code: formDefinition.code,
			name: formDefinition.name,
			schema: formDefinitionVersion.schema,
		})
		.from(formDefinition)
		.innerJoin(
			formDefinitionVersion,
			eq(formDefinition.publishedVersionId, formDefinitionVersion.id),
		)
		.where(
			and(
				eq(formDefinition.isPublished, true),
				isNull(formDefinition.deletedAt),
			),
		)
		.limit(3);

	return {
		contract: describeFormSchemaContract(),
		referenceSources: APP_REFERENCE_SOURCES.map((source) => ({
			key: source.key,
			label: source.label,
			multiple: source.multiple ?? false,
		})),
		functionGroups: describeFunctionsByCategory(),
		fieldTypeGroups: FIELD_TYPE_GROUPS.map((group) => ({
			label: group.label,
			types: group.types,
		})),
		templates: templates.map((template) => ({
			name: `${template.name}(${template.code})`,
			schema: template.schema,
		})),
	};
}

/** 待填充的 AI 字段实例（定时任务扫描） */
export async function listAiPendingInstances(limit = 20): Promise<string[]> {
	const rows = await db
		.select({ id: formInstance.id })
		.from(formInstance)
		.where(
			and(eq(formInstance.aiPending, true), isNull(formInstance.deletedAt)),
		)
		.limit(limit);
	return rows.map((row) => row.id);
}

/**
 * 填充单个实例的 AI 字段
 * 失败时保留 aiPending（下次任务重试），成功后清除标记并落一条 ai 来源的修订。
 */
export async function fillAiFields(args: {
	instance: FormInstanceRecord;
}): Promise<{ filled: number }> {
	const { instance } = args;
	const aiFields = flattenFields(instance.schemaSnapshot.fields).filter(
		(field) => field.type === "ai" && field.ai,
	);
	if (aiFields.length === 0) {
		await clearAiPending(instance.id);
		return { filled: 0 };
	}

	const data = { ...instance.data };
	let filled = 0;

	for (const field of aiFields) {
		const config = field.ai;
		if (!config) continue;
		const inputs = (config.inputFields ?? [])
			.map((key) => `${field.label}-${key}: ${stringifyValue(data[key])}`)
			.join("\n");
		try {
			const text = await completeText({
				systemPrompts: [
					"You are filling a form field. Reply with only the field value, no explanation.",
				],
				messages: [
					{
						role: "user",
						content: `${config.prompt}\n\n表单数据：\n${inputs || JSON.stringify(data)}`,
					},
				],
			});
			const value = text.trim();
			if (value) {
				data[field.key] = value;
				filled += 1;
			}
		} catch {}
	}

	if (filled > 0) {
		await db
			.update(formInstance)
			.set({ data, updatedAt: new Date() })
			.where(eq(formInstance.id, instance.id));

		const { appendAiRevision } = await import("./form-revision.server");
		await appendAiRevision(instance.id, data, instance.refSnapshot);
	}

	await clearAiPending(instance.id);
	return { filled };
}

/** 清除 AI 待生成标记 */
async function clearAiPending(instanceId: string): Promise<void> {
	await db
		.update(formInstance)
		.set({ aiPending: false })
		.where(eq(formInstance.id, instanceId));
}

/** 值转文本（AI 字段输入） */
function stringifyValue(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (Array.isArray(value)) return value.join("、");
	if (typeof value === "object") return JSON.stringify(value);
	return String(value);
}
