/**
 * 客户端组织共享 Zod Schema
 */
import { z } from "zod";

/** 组织编码：对外唯一标识，限 ASCII 字母数字与 - _ */
export const clientOrgCodeSchema = z
	.string()
	.trim()
	.min(1, "组织编码不能为空")
	.max(50)
	.regex(/^[A-Za-z0-9_-]+$/, "组织编码仅支持字母、数字、连字符与下划线");

/** 组织名称 */
export const clientOrgNameSchema = z
	.string()
	.trim()
	.min(1, "组织名称不能为空")
	.max(50);

/** 排序权重 */
export const orgSortOrderSchema = z.number().int().min(0).max(9999);

/** 新建组织 */
export const clientOrgCreateSchema = z.object({
	code: clientOrgCodeSchema,
	name: clientOrgNameSchema,
	description: z.string().optional(),
	sortOrder: orgSortOrderSchema.optional(),
});

/** 更新组织 */
export const clientOrgUpdateSchema = z.object({
	id: z.string().min(1),
	code: clientOrgCodeSchema.optional(),
	name: clientOrgNameSchema.optional(),
	description: z.string().optional(),
	sortOrder: orgSortOrderSchema.optional(),
});

/** 组织同级排序（拖拽换序后整体下发，一次落库） */
export const clientOrgReorderSchema = z.object({
	orderedIds: z.array(z.string().min(1)).min(1),
});
