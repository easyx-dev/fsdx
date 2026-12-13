/**
 * 字段树的纯操作：设计器与 AI 补丁共用，全部返回新对象
 *
 * 路径约定：以字段 key 链表示（如 `items/qty`），而不是数组下标——
 * 拖拽排序后下标会变，key 链保持稳定，选中态与 AI 补丁都按路径定位。
 */

import type { FormField, FormSchema } from "./form.types";

/** 作用域：某个字段列表与其父路径 */
interface FieldScope {
	fields: FormField[];
	parentPath: string;
}

/** 按路径定位字段与其所在作用域 */
export function locateField(
	schema: FormSchema,
	path: string,
): { field: FormField; scope: FieldScope; index: number } | null {
	if (!path) return null;
	const parts = path.split("/");
	let fields = schema.fields;
	let parentPath = "";
	for (let depth = 0; depth < parts.length; depth++) {
		const key = parts[depth];
		const index = fields.findIndex((field) => field.key === key);
		if (index < 0) return null;
		if (depth === parts.length - 1) {
			return { field: fields[index], scope: { fields, parentPath }, index };
		}
		const next = fields[index].children;
		if (!next) return null;
		fields = next;
		parentPath = parentPath ? `${parentPath}/${key}` : key;
	}
	return null;
}

/** 取某路径下的字段列表（空路径为根） */
export function fieldsAtPath(
	schema: FormSchema,
	parentPath: string,
): FormField[] {
	if (!parentPath) return schema.fields;
	const located = locateField(schema, parentPath);
	return located?.field.children ?? [];
}

/** 更新字段属性（返回新 schema，不改原对象） */
export function updateFieldAtPath(
	schema: FormSchema,
	path: string,
	patch: Partial<FormField>,
): FormSchema {
	const located = locateField(schema, path);
	if (!located) return schema;
	const { scope, index } = located;
	const next = [...scope.fields];
	next[index] = { ...next[index], ...patch };
	return replaceScope(schema, scope.parentPath, next);
}

/** 删除字段 */
export function removeFieldAtPath(
	schema: FormSchema,
	path: string,
): FormSchema {
	const located = locateField(schema, path);
	if (!located) return schema;
	const { scope, index } = located;
	const next = scope.fields.filter((_field, position) => position !== index);
	return replaceScope(schema, scope.parentPath, next);
}

/** 在指定父级末尾追加字段 */
export function appendField(
	schema: FormSchema,
	parentPath: string,
	field: FormField,
): FormSchema {
	const current = fieldsAtPath(schema, parentPath);
	return replaceScope(schema, parentPath, [...current, field]);
}

/** 在指定父级的指定位置插入字段（越界自动收敛到末尾） */
export function insertFieldAtPath(
	schema: FormSchema,
	parentPath: string,
	index: number,
	field: FormField,
): FormSchema {
	const current = [...fieldsAtPath(schema, parentPath)];
	const at = Math.max(0, Math.min(index, current.length));
	current.splice(at, 0, field);
	return replaceScope(schema, parentPath, current);
}

/** 同父级内移动（拖拽排序） */
export function moveFieldWithinParent(
	schema: FormSchema,
	parentPath: string,
	fromIndex: number,
	toIndex: number,
): FormSchema {
	const current = [...fieldsAtPath(schema, parentPath)];
	if (
		fromIndex < 0 ||
		toIndex < 0 ||
		fromIndex >= current.length ||
		toIndex >= current.length ||
		fromIndex === toIndex
	) {
		return schema;
	}
	const [moved] = current.splice(fromIndex, 1);
	current.splice(toIndex, 0, moved);
	return replaceScope(schema, parentPath, current);
}

/**
 * 跨父级移动：把 path 字段移到 parentPath 的第 index 位
 * 目标父级不存在、或目标父级位于被移动字段自身子树内时按无效处理（返回原 schema）
 */
export function moveFieldTo(
	schema: FormSchema,
	path: string,
	parentPath: string,
	index?: number,
): FormSchema {
	const located = locateField(schema, path);
	if (!located) return schema;
	if (
		parentPath &&
		(parentPath === path || parentPath.startsWith(`${path}/`))
	) {
		return schema;
	}
	const removed = removeFieldAtPath(schema, path);
	return insertFieldAtPath(
		removed,
		parentPath,
		index ?? Infinity,
		located.field,
	);
}

/** 用整份字段替换指定路径（AI 改类型时清理旧配置用） */
export function replaceFieldAtPath(
	schema: FormSchema,
	path: string,
	field: FormField,
): FormSchema {
	const located = locateField(schema, path);
	if (!located) return schema;
	const { scope, index } = located;
	const next = [...scope.fields];
	next[index] = field;
	return replaceScope(schema, scope.parentPath, next);
}

/** 复制字段（key 追加序号，子级同步重命名） */
export function duplicateFieldAtPath(
	schema: FormSchema,
	path: string,
	existingKeys: ReadonlySet<string>,
): FormSchema {
	const located = locateField(schema, path);
	if (!located) return schema;
	const { scope, index } = located;

	const clone = cloneWithUniqueKey(located.field, existingKeys);
	const next = [...scope.fields];
	next.splice(index + 1, 0, clone);
	return replaceScope(schema, scope.parentPath, next);
}

/** 深拷贝字段并生成唯一 key */
function cloneWithUniqueKey(
	field: FormField,
	existingKeys: ReadonlySet<string>,
): FormField {
	const key = uniqueKeyFrom(field.key, existingKeys);
	const taken = new Set(existingKeys);
	taken.add(key);
	return {
		...field,
		key,
		label: `${field.label} 副本`,
		children: field.children?.map((child) => cloneWithUniqueKey(child, taken)),
	};
}

/** 生成不重复的 key（`_copy` 递增序号） */
export function uniqueKeyFrom(
	base: string,
	existingKeys: ReadonlySet<string>,
): string {
	const root = base.replace(/_copy\d*$/, "");
	let index = 1;
	let candidate = `${root}_copy`;
	while (existingKeys.has(candidate)) {
		index += 1;
		candidate = `${root}_copy${index}`;
	}
	return candidate;
}

/** 用新列表替换指定作用域 */
function replaceScope(
	schema: FormSchema,
	parentPath: string,
	fields: FormField[],
): FormSchema {
	if (!parentPath) return { ...schema, fields };
	const located = locateField(schema, parentPath);
	if (!located) return schema;
	return updateFieldAtPath(schema, parentPath, { children: fields });
}

/** 收集全树 key */
export function collectKeys(schema: FormSchema): Set<string> {
	const keys = new Set<string>();
	const walk = (fields: readonly FormField[]) => {
		for (const field of fields) {
			keys.add(field.key);
			if (field.children) walk(field.children);
		}
	};
	walk(schema.fields);
	return keys;
}

/** 扁平字段条目：下拉选择器要展示「名称 · key」，规则目标还要判类型 */
export interface FieldEntry {
	key: string;
	label: string;
	type: FormField["type"];
	/** key 链路径（与画布选中态一致） */
	path: string;
	/** 所在父级路径（根为空串） */
	parentPath: string;
}

/**
 * 扁平化整棵字段树（含子表单/分组内的嵌套字段），顺序与画布一致
 *
 * 子表单内的引用字段同样可以作负责人字段或 lookup 跳板，因此这里不做顶层过滤。
 */
export function flattenFields(fields: readonly FormField[]): FieldEntry[] {
	const entries: FieldEntry[] = [];
	const walk = (list: readonly FormField[], parentPath: string) => {
		for (const field of list) {
			const path = parentPath ? `${parentPath}/${field.key}` : field.key;
			entries.push({
				key: field.key,
				label: field.label,
				type: field.type,
				path,
				parentPath,
			});
			if (field.children?.length) walk(field.children, path);
		}
	};
	walk(fields, "");
	return entries;
}

/**
 * 字段是否为容器：只有子表单/分组可以承载子字段
 * 根路径（空串）永远视为容器
 */
export function isContainerPath(
	schema: FormSchema,
	parentPath: string,
): boolean {
	if (!parentPath) return true;
	const located = locateField(schema, parentPath);
	if (!located) return false;
	return located.field.type === "subform" || located.field.type === "group";
}
