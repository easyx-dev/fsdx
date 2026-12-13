/**
 * AI 表单补丁协议：结构化操作 + 顺序应用
 *
 * 相比「让模型重写整份 DSL」，补丁只表达差异，画布与历史数据都不受影响；
 * 应用后仍由调用方跑 `parseFormSchema` 与 lint，因此这里只负责结构性的
 * 增删改移与类型切换时的旧配置清理，不承担语义校验。
 */

import { z } from "zod";
import {
	appendField,
	collectKeys,
	insertFieldAtPath,
	isContainerPath,
	locateField,
	moveFieldTo,
	removeFieldAtPath,
	replaceFieldAtPath,
} from "../schema/field-tree";
import {
	fieldKeySchema,
	fieldSchema,
	formRuleSchema,
	serialRuleSchema,
} from "../schema/form.schema";
import type { FormField, FormRule, FormSchema } from "../schema/form.types";

const pathSchema = z.string().min(1).max(300);
const parentSchema = z.string().max(300).optional();
const indexSchema = z.number().int().min(0).optional();
/** 属性补丁保持宽松：最终由整份 schema 的 zod/lint 兜底 */
const loosePatchSchema = z.record(z.string(), z.unknown());

export const formOperationSchema = z.discriminatedUnion("op", [
	z.object({
		op: z.literal("add_field"),
		parent: parentSchema,
		index: indexSchema,
		field: fieldSchema,
	}),
	z.object({
		op: z.literal("update_field"),
		path: pathSchema,
		patch: loosePatchSchema,
	}),
	z.object({ op: z.literal("remove_field"), path: pathSchema }),
	z.object({
		op: z.literal("move_field"),
		path: pathSchema,
		parent: parentSchema,
		index: indexSchema,
	}),
	z.object({
		op: z.literal("set_form"),
		patch: z.object({
			title: z.string().optional(),
			description: z.string().optional(),
			titleFieldKey: fieldKeySchema.optional(),
			ownerFieldKey: fieldKeySchema.optional(),
			layout: z
				.object({ columns: z.number().int().min(1).max(24).optional() })
				.optional(),
			serial: serialRuleSchema.optional(),
		}),
	}),
	z.object({ op: z.literal("add_rule"), rule: formRuleSchema }),
	z.object({
		op: z.literal("update_rule"),
		id: z.string().min(1),
		patch: loosePatchSchema,
	}),
	z.object({ op: z.literal("remove_rule"), id: z.string().min(1) }),
]);

export type FormOperation = z.infer<typeof formOperationSchema>;

/** 一次回复携带的操作列表 */
export const formOperationsSchema = z.array(formOperationSchema).max(100);

export interface ApplyFormOperationsResult {
	schema: FormSchema;
	/** 逐条操作的失败原因；非空时调用方不应采用结果 */
	errors: string[];
}

/** 顺序应用补丁；单条失败不影响后续记录，最终由调用方根据 errors 决定是否采用 */
export function applyFormOperations(
	schema: FormSchema,
	operations: readonly FormOperation[],
): ApplyFormOperationsResult {
	let next = schema;
	const errors: string[] = [];
	for (const [index, operation] of operations.entries()) {
		try {
			next = applyOne(next, operation);
		} catch (error) {
			errors.push(
				`第 ${index + 1} 个操作（${operation.op}）：${
					error instanceof Error ? error.message : String(error)
				}`,
			);
		}
	}
	return { schema: next, errors };
}

/** 应用单条操作；无效路径、容器与 key 冲突直接抛错 */
function applyOne(schema: FormSchema, operation: FormOperation): FormSchema {
	switch (operation.op) {
		case "add_field": {
			const parent = operation.parent ?? "";
			assertContainer(schema, parent);
			assertKeysAvailable(operation.field, collectKeys(schema));
			return operation.index === undefined
				? appendField(schema, parent, operation.field)
				: insertFieldAtPath(schema, parent, operation.index, operation.field);
		}
		case "update_field": {
			const located = locateField(schema, operation.path);
			if (!located) throw new Error(`字段路径「${operation.path}」不存在`);
			const patch = operation.patch as Partial<FormField>;
			if (patch.key !== undefined && patch.key !== located.field.key) {
				throw new Error("不允许修改字段 key（会与历史数据失联）");
			}
			let nextField: FormField = { ...located.field, ...patch };
			if (patch.type && patch.type !== located.field.type) {
				nextField = pruneForType(nextField, patch.type);
			}
			nextField.key = located.field.key;
			return replaceFieldAtPath(schema, operation.path, nextField);
		}
		case "remove_field": {
			if (!locateField(schema, operation.path)) {
				throw new Error(`字段路径「${operation.path}」不存在`);
			}
			return removeFieldAtPath(schema, operation.path);
		}
		case "move_field": {
			const parent = operation.parent ?? "";
			assertContainer(schema, parent);
			const moved = moveFieldTo(
				schema,
				operation.path,
				parent,
				operation.index,
			);
			if (moved === schema) {
				throw new Error(`字段路径「${operation.path}」不存在或目标位置非法`);
			}
			return moved;
		}
		case "set_form":
			return { ...schema, ...operation.patch };
		case "add_rule": {
			const rules = schema.rules ?? [];
			if (rules.some((rule) => rule.id === operation.rule.id)) {
				throw new Error(`联动规则 id「${operation.rule.id}」已存在`);
			}
			assertRuleKeys(schema, operation.rule);
			return { ...schema, rules: [...rules, operation.rule] };
		}
		case "update_rule": {
			const rules = schema.rules ?? [];
			const index = rules.findIndex((rule) => rule.id === operation.id);
			if (index < 0) throw new Error(`联动规则「${operation.id}」不存在`);
			const merged = {
				...rules[index],
				...(operation.patch as Partial<FormRule>),
			} as FormRule;
			const parsed = formRuleSchema.safeParse(merged);
			if (!parsed.success) {
				throw new Error(
					parsed.error.issues.map((issue) => issue.message).join("；"),
				);
			}
			const next = [...rules];
			next[index] = merged;
			return { ...schema, rules: next };
		}
		case "remove_rule": {
			const rules = schema.rules ?? [];
			if (!rules.some((rule) => rule.id === operation.id)) {
				throw new Error(`联动规则「${operation.id}」不存在`);
			}
			return {
				...schema,
				rules: rules.filter((rule) => rule.id !== operation.id),
			};
		}
	}
}

function assertContainer(schema: FormSchema, parentPath: string): void {
	if (!parentPath) return;
	if (!isContainerPath(schema, parentPath)) {
		throw new Error(`目标容器「${parentPath}」不存在或不是子表单/分组`);
	}
}

/** 新增字段的 key（含子级）不得与现有 key 冲突 */
function assertKeysAvailable(field: FormField, existing: Set<string>): void {
	const walk = (current: FormField) => {
		if (existing.has(current.key)) {
			throw new Error(`字段 key「${current.key}」已存在`);
		}
		existing.add(current.key);
		for (const child of current.children ?? []) walk(child);
	};
	walk(field);
}

function assertRuleKeys(schema: FormSchema, rule: FormRule): void {
	if (!locateField(schema, rule.target)) {
		throw new Error(`联动规则的目标字段「${rule.target}」不存在`);
	}
}

/** 改类型时清理旧类型的专属配置，避免把 options/reference/children 带到新类型 */
function pruneForType(field: FormField, type: FormField["type"]): FormField {
	const next: FormField = { ...field, type };
	const choiceTypes = new Set(["select", "multiSelect", "radio", "checkbox"]);
	if (!choiceTypes.has(type)) {
		delete next.options;
		delete next.dictKey;
	}
	if (type !== "reference") delete next.reference;
	if (type !== "lookup") delete next.lookup;
	if (type !== "rollup") delete next.rollup;
	if (type !== "ai") delete next.ai;
	if (type !== "subform" && type !== "group") delete next.children;
	if (type === "lookup" || type === "rollup") delete next.computed;
	if ((type === "subform" || type === "group") && next.children === undefined) {
		next.children = [];
	}
	return next;
}

/** 补丁的中文摘要（补丁卡片展示用） */
export function summarizeFormOperations(
	schema: FormSchema,
	operations: readonly FormOperation[],
): string[] {
	return operations.map((operation) => {
		switch (operation.op) {
			case "add_field":
				return `新增字段「${operation.field.label}」（${operation.field.key}）${
					operation.parent ? `到「${pathLabel(schema, operation.parent)}」` : ""
				}`;
			case "update_field":
				return `修改字段「${fieldLabel(schema, operation.path)}」${
					Object.keys(operation.patch).length
						? `：${Object.keys(operation.patch).join("、")}`
						: ""
				}`;
			case "remove_field":
				return `删除字段「${fieldLabel(schema, operation.path)}」`;
			case "move_field":
				return `移动字段「${fieldLabel(schema, operation.path)}」到「${
					operation.parent ? pathLabel(schema, operation.parent) : "表单根级"
				}」${operation.index === undefined ? "" : `第 ${operation.index + 1} 位`}`;
			case "set_form":
				return `调整表单设置：${Object.keys(operation.patch).join("、")}`;
			case "add_rule":
				return `新增联动规则「${operation.rule.id}」`;
			case "update_rule":
				return `修改联动规则「${operation.id}」`;
			case "remove_rule":
				return `删除联动规则「${operation.id}」`;
			default:
				// 联合类型已穷尽；default 仅用于满足 lint 的返回路径要求
				return "";
		}
	});
}

function fieldLabel(schema: FormSchema, path: string): string {
	return locateField(schema, path)?.field.label ?? path;
}

function pathLabel(schema: FormSchema, path: string): string {
	return locateField(schema, path)?.field.label ?? path;
}

/** 给模型的操作协议说明（随系统提示注入） */
export function describeFormOperations(): string {
	return `可用补丁操作（operations 数组，按顺序应用；下列字段名是固定契约，不要自创别名）：
- add_field：{ "op":"add_field", "parent"?:string, "index"?:number, "field":字段对象 }；parent 省略为根级，index 省略为末尾。
- update_field：{ "op":"update_field", "path":string, "patch":{要修改的属性} }；patch 里不要放 key。
- remove_field：{ "op":"remove_field", "path":string }。
- move_field：{ "op":"move_field", "path":string, "parent"?:string, "index"?:number }。
- set_form：{ "op":"set_form", "patch":{title?/description?/titleFieldKey?/ownerFieldKey?/layout?/serial?} }；表单级设置必须放在 patch 里。
- add_rule：{ "op":"add_rule", "rule":完整规则对象 }。
- update_rule：{ "op":"update_rule", "id":string, "patch":{要修改的规则属性} }。
- remove_rule：{ "op":"remove_rule", "id":string }。

path 是字段 key 链，例如 "items/qty"；根级路径为空字符串。
示例（注意 update_field 用 patch、add_field 用 field，二者不要混用）：
{"operations":[
  {"op":"set_form","patch":{"title":"差旅报销单"}},
  {"op":"update_field","path":"title","patch":{"label":"报销事由","required":true}},
  {"op":"add_field","parent":"items","index":0,"field":{"key":"amount","type":"money","label":"金额","span":12}},
  {"op":"move_field","path":"remark","parent":"items","index":1},
  {"op":"add_rule","rule":{"id":"r1","when":"total > 1000","target":"invoice","effect":{"required":true}}}
]}`;
}
