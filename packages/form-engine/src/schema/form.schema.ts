/**
 * 表单 DSL 的 zod 定义：校验的单一事实来源
 *
 * 三重用途，共用同一份定义，避免漂移：
 * 1. 保存前的合法性校验（服务端必用）
 * 2. `z.toJSONSchema()` 派生出注入 AI prompt 的输出契约
 * 3. 设计器属性面板与渲染器的字段约束依据
 *
 * 这里只做「结构 + 类型专属必填项」校验；语义层面的检查（悬空引用、循环依赖、
 * 引用源是否存在、聚合与类型是否匹配等）集中在 lint.ts，避免一处承担过多职责。
 */

import { z } from "zod";
import { parseExpression } from "./expression";
import {
	AGGREGATIONS,
	FIELD_TYPES,
	SERIAL_RESET_PERIODS,
} from "./form.constants";
import type { FormField, FormSchema } from "./form.types";

/** 字段 key：稳定标识，公式与数据都以它为准，故限制为 ASCII 标识符 */
export const fieldKeySchema = z
	.string()
	.regex(
		/^[A-Za-z_][A-Za-z0-9_]*$/,
		"字段 key 只能由字母、数字与下划线组成，且不能以数字开头",
	);

/** 表达式文本：语法错误在此暴露，且错误文案直接来自解析器 */
export const exprTextSchema = z.string().superRefine((value, ctx) => {
	if (!value.trim()) {
		ctx.addIssue({ code: "custom", message: "表达式不能为空" });
		return;
	}
	const parsed = parseExpression(value);
	if (!parsed.ok) {
		ctx.addIssue({ code: "custom", message: parsed.error });
	}
});

export const formOptionSchema = z.object({
	label: z.string().min(1, "选项文案不能为空"),
	value: z.string().min(1, "选项值不能为空"),
	disabled: z.boolean().optional(),
});

export const fieldValidatorsSchema = z
	.object({
		minLength: z.number().int().min(0).optional(),
		maxLength: z.number().int().min(1).optional(),
		min: z.number().optional(),
		max: z.number().optional(),
		pattern: z.string().optional(),
		message: z.string().optional(),
	})
	.superRefine((value, ctx) => {
		if (
			value.minLength !== undefined &&
			value.maxLength !== undefined &&
			value.minLength > value.maxLength
		) {
			ctx.addIssue({
				code: "custom",
				message: "最小长度不能大于最大长度",
			});
		}
		if (
			value.min !== undefined &&
			value.max !== undefined &&
			value.min > value.max
		) {
			ctx.addIssue({ code: "custom", message: "下界不能大于上界" });
		}
		if (value.pattern !== undefined) {
			try {
				new RegExp(value.pattern);
			} catch {
				ctx.addIssue({ code: "custom", message: "正则模式不合法" });
			}
		}
	});

export const referenceConfigSchema = z.object({
	source: z.string().min(1, "必须指定引用源"),
	multiple: z.boolean().optional(),
	formCode: z.string().min(1).optional(),
	filter: exprTextSchema.optional(),
});

export const lookupConfigSchema = z.object({
	viaField: fieldKeySchema,
	field: z.string().min(1, "必须指定目标字段"),
});

export const rollupConfigSchema = lookupConfigSchema.extend({
	agg: z.enum(AGGREGATIONS),
});

export const aiConfigSchema = z.object({
	prompt: z.string().min(1, "AI 字段必须有生成指令"),
	inputFields: z.array(fieldKeySchema).optional(),
	outputType: z.enum(["text", "select"]).optional(),
});

export const fieldAnalyticsSchema = z.object({
	hidden: z.boolean().optional(),
	asFilter: z.boolean().optional(),
	asDimension: z.boolean().optional(),
	measure: z.enum(AGGREGATIONS).optional(),
});

/** 需要数据源的字段类型：必须有 options 或 dictKey 之一 */
const CHOICE_TYPES = ["select", "multiSelect", "radio", "checkbox"] as const;

/** 字段定义（递归，故用 lazy + 显式类型约束保证与 FormField 一致） */
export const fieldSchema: z.ZodType<FormField> = z.lazy(() =>
	z
		.object({
			key: fieldKeySchema,
			type: z.enum(FIELD_TYPES),
			label: z.string().min(1, "字段名称不能为空"),
			description: z.string().optional(),
			span: z.number().int().min(1).max(24).optional(),
			spanTablet: z.number().int().min(1).max(24).optional(),
			spanMobile: z.number().int().min(1).max(24).optional(),
			required: z.boolean().optional(),
			disabled: z.boolean().optional(),
			placeholder: z.string().optional(),
			defaultValue: z.json().optional(),
			options: z.array(formOptionSchema).optional(),
			dictKey: z.string().min(1).optional(),
			validators: fieldValidatorsSchema.optional(),
			reference: referenceConfigSchema.optional(),
			lookup: lookupConfigSchema.optional(),
			rollup: rollupConfigSchema.optional(),
			ai: aiConfigSchema.optional(),
			analytics: fieldAnalyticsSchema.optional(),
			visibleWhen: exprTextSchema.optional(),
			computed: exprTextSchema.optional(),
			children: z.array(fieldSchema).optional(),
		})
		.superRefine((field, ctx) => {
			requireConfig(field, "reference", ctx, "引用字段必须配置引用源");
			requireConfig(field, "lookup", ctx, "lookup 字段必须配置取数来源");
			requireConfig(field, "rollup", ctx, "rollup 字段必须配置汇总来源");
			requireConfig(field, "ai", ctx, "AI 字段必须配置生成指令");
			if (CHOICE_TYPES.includes(field.type as (typeof CHOICE_TYPES)[number])) {
				if (!field.options?.length && !field.dictKey) {
					ctx.addIssue({
						code: "custom",
						message: "选择类字段必须提供选项或字典编码",
						path: ["options"],
					});
				}
			}
			if (field.children?.length) {
				if (field.type !== "subform" && field.type !== "group") {
					ctx.addIssue({
						code: "custom",
						message: "只有子表单与分组可以包含嵌套字段",
						path: ["children"],
					});
				}
			}
			// 派生字段不承载用户输入，不应被标记为必填或可编辑
			if (field.type === "lookup" || field.type === "rollup") {
				if (field.required) {
					ctx.addIssue({
						code: "custom",
						message: "派生字段不支持必填",
						path: ["required"],
					});
				}
				if (field.computed) {
					ctx.addIssue({
						code: "custom",
						message: "派生字段由引用数据实时计算，不能再配置公式",
						path: ["computed"],
					});
				}
			}
		}),
);

/** 类型专属配置的必填校验 */
function requireConfig(
	field: FormField,
	key: "reference" | "lookup" | "rollup" | "ai",
	ctx: z.RefinementCtx,
	message: string,
): void {
	const needsConfig =
		(key === "ai" && field.type === "ai") ||
		(key === "reference" && field.type === "reference") ||
		((key === "lookup" || key === "rollup") && field.type === key);
	if (needsConfig && !field[key]) {
		ctx.addIssue({ code: "custom", message, path: [key] });
	}
}

export const ruleEffectSchema = z.object({
	visible: z.boolean().optional(),
	required: z.boolean().optional(),
	disabled: z.boolean().optional(),
	value: exprTextSchema.optional(),
	clear: z.boolean().optional(),
	optionsFrom: exprTextSchema.optional(),
});

export const formRuleSchema = z.object({
	id: z.string().min(1, "规则必须有标识"),
	when: exprTextSchema,
	target: fieldKeySchema,
	effect: ruleEffectSchema,
});

export const serialRuleSchema = z.object({
	fieldKey: fieldKeySchema.optional(),
	prefix: z.string().optional(),
	dateFormat: z.string().optional(),
	digits: z.number().int().min(1).max(12).optional(),
	reset: z.enum(SERIAL_RESET_PERIODS).optional(),
});

/** 收集字段树中的全部 key（含子表单） */
export function collectFieldKeys(fields: readonly FormField[]): string[] {
	const keys: string[] = [];
	const walk = (list: readonly FormField[]) => {
		for (const field of list) {
			keys.push(field.key);
			if (field.children?.length) walk(field.children);
		}
	};
	walk(fields);
	return keys;
}

/** 表单定义根 schema */
export const formSchema: z.ZodType<FormSchema> = z
	.object({
		version: z.literal(1),
		title: z.string().optional(),
		description: z.string().optional(),
		titleFieldKey: fieldKeySchema.optional(),
		ownerFieldKey: fieldKeySchema.optional(),
		layout: z
			.object({
				columns: z.number().int().min(1).max(24).optional(),
			})
			.optional(),
		fields: z.array(fieldSchema).min(1, "表单至少需要一个字段"),
		rules: z.array(formRuleSchema).optional(),
		serial: serialRuleSchema.optional(),
	})
	.superRefine((schema, ctx) => {
		const keys = collectFieldKeys(schema.fields);

		// 重复 key 会让数据互相覆盖，属结构性错误，必须在结构层拦下
		const seen = new Set<string>();
		for (const key of keys) {
			if (seen.has(key)) {
				ctx.addIssue({
					code: "custom",
					message: `字段 key「${key}」重复`,
					path: ["fields"],
				});
			}
			seen.add(key);
		}

		if (schema.titleFieldKey && !seen.has(schema.titleFieldKey)) {
			ctx.addIssue({
				code: "custom",
				message: `标题字段「${schema.titleFieldKey}」不存在`,
				path: ["titleFieldKey"],
			});
		}
		if (schema.ownerFieldKey && !seen.has(schema.ownerFieldKey)) {
			ctx.addIssue({
				code: "custom",
				message: `负责人字段「${schema.ownerFieldKey}」不存在`,
				path: ["ownerFieldKey"],
			});
		}
		for (const [index, rule] of (schema.rules ?? []).entries()) {
			if (!seen.has(rule.target)) {
				ctx.addIssue({
					code: "custom",
					message: `联动规则「${rule.id}」的目标字段不存在`,
					path: ["rules", index, "target"],
				});
			}
		}
	});

/** 解析并校验表单定义；失败时返回可读错误清单 */
export function parseFormSchema(
	input: unknown,
):
	| { ok: true; schema: FormSchema }
	| { ok: false; issues: Array<{ path: string; message: string }> } {
	const result = formSchema.safeParse(input);
	if (result.success) return { ok: true, schema: result.data };
	return {
		ok: false,
		issues: result.error.issues.map((issue) => ({
			path: issue.path.join("."),
			message: issue.message,
		})),
	};
}
