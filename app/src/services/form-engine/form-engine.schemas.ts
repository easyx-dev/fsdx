/**
 * 表单域 zod 入参定义（单一来源）
 *
 * DSL 本身的结构校验直接复用引擎的 formSchema（`@fsdx/form-engine/schema`），
 * 这里只定义「宿主侧入参」，避免两处各写一份字段约束。
 */

import { formQuerySchema, formSchema } from "@fsdx/form-engine/schema";
import { z } from "zod";

/** 表单编码：业务类型标识，创建后不可改 */
export const formCodeSchema = z
	.string()
	.trim()
	.min(1, "表单编码不能为空")
	.max(64, "表单编码最多 64 个字符")
	.regex(
		/^[a-z][a-z0-9_]*$/,
		"表单编码只能由小写字母、数字与下划线组成，且以小写字母开头",
	);

export const formNameSchema = z
	.string()
	.trim()
	.min(1, "表单名称不能为空")
	.max(100, "表单名称最多 100 个字符");

export const formSortOrderSchema = z.number().int().min(0).max(9999);

/** 新建表单定义 */
export const formDefinitionCreateSchema = z.object({
	code: formCodeSchema,
	name: formNameSchema,
	description: z.string().max(1000).optional(),
	schema: formSchema,
	sortOrder: formSortOrderSchema.optional(),
	isPublished: z.boolean().optional(),
});

/** 更新表单定义（编码不可改） */
export const formDefinitionUpdateSchema = z.object({
	id: z.uuid("表单 id 不合法"),
	name: formNameSchema.optional(),
	description: z.string().max(1000).nullable().optional(),
	schema: formSchema.optional(),
	sortOrder: formSortOrderSchema.optional(),
	isPublished: z.boolean().optional(),
});

/** 版本回退 */
export const formDefinitionRevertSchema = z.object({
	id: z.uuid("表单 id 不合法"),
	version: z.number().int().min(1),
});

/** 表单定义列表查询 */
export const formDefinitionListQuerySchema = z.object({
	keyword: z.string().trim().max(100).optional(),
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(200).optional(),
	sort: z.enum(["createdAt", "updatedAt", "name", "sortOrder"]).optional(),
	sortOrder: z.enum(["ascend", "descend"]).optional(),
});

/** 实例保存：同一入口同时承载草稿与提交 */
export const formInstanceSaveSchema = z.object({
	definitionId: z.uuid("表单 id 不合法"),
	/** 传 id 表示更新既有实例 */
	id: z.uuid("实例 id 不合法").optional(),
	data: z.record(z.string(), z.json()),
	status: z.enum(["draft", "submitted"]),
});

/** 实例修改（已提交实例的编辑，落新修订） */
export const formInstanceReviseSchema = z.object({
	id: z.uuid("实例 id 不合法"),
	data: z.record(z.string(), z.json()),
});

/** 实例列表查询：筛选条件复用引擎的中立查询 AST */
/** 统计查询 */
export const formAnalyticsQuerySchema = z.object({
	definitionId: z.uuid("表单 id 不合法"),
	query: formQuerySchema,
});

/** 命名视图 */
export const formDataViewSchema = z.object({
	id: z.uuid("视图 id 不合法").optional(),
	definitionId: z.uuid("表单 id 不合法"),
	name: z.string().trim().min(1, "视图名称不能为空").max(100),
	viewType: z.enum(["table", "kanban", "calendar", "gallery", "analytics"]),
	query: formQuerySchema,
	viewConfig: z.record(z.string(), z.json()).optional(),
	isDefault: z.boolean().optional(),
});

/** 字段级权限保存：整表替换式提交 */
export const formFieldPermissionSaveSchema = z.object({
	definitionId: z.uuid("表单 id 不合法"),
	items: z.array(
		z.object({
			roleId: z.uuid("角色 id 不合法"),
			fieldKey: z.string().trim().min(1),
			access: z.enum(["read", "write", "hidden"]),
		}),
	),
});

/** 数据权限保存 */
export const formDataPermissionSaveSchema = z.object({
	definitionId: z.uuid("表单 id 不合法"),
	items: z.array(
		z.object({
			roleId: z.uuid("角色 id 不合法"),
			scope: z.enum([
				"all",
				"dept",
				"dept_and_children",
				"self",
				"custom_depts",
			]),
			customDeptIds: z.array(z.uuid()).optional(),
		}),
	),
});
