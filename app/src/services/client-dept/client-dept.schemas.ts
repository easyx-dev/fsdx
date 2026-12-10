/**
 * 客户端部门共享 Zod Schema
 */
import { z } from "zod";

/** 部门编码：组织内唯一标识，限 ASCII 字母数字与 - _ */
export const clientDeptCodeSchema = z
	.string()
	.trim()
	.min(1, "部门编码不能为空")
	.max(50)
	.regex(/^[A-Za-z0-9_-]+$/, "部门编码仅支持字母、数字、连字符与下划线");

/** 部门名称 */
export const clientDeptNameSchema = z
	.string()
	.trim()
	.min(1, "部门名称不能为空")
	.max(50);

/** 排序权重 */
export const deptSortOrderSchema = z.number().int().min(0).max(9999);

/** 新建部门（parentId 为 null 表示组织内根级部门） */
export const clientDeptCreateSchema = z.object({
	orgId: z.string().min(1),
	parentId: z.string().min(1).nullable().optional(),
	code: clientDeptCodeSchema,
	name: clientDeptNameSchema,
	leaderUserId: z.string().min(1).nullable().optional(),
	description: z.string().optional(),
	sortOrder: deptSortOrderSchema.optional(),
});

/** 更新部门（不含父节点变更，换父走 move） */
export const clientDeptUpdateSchema = z.object({
	id: z.string().min(1),
	code: clientDeptCodeSchema.optional(),
	name: clientDeptNameSchema.optional(),
	leaderUserId: z.string().min(1).nullable().optional(),
	description: z.string().optional(),
	sortOrder: deptSortOrderSchema.optional(),
});

/** 移动部门：换父 + 落点新同级顺序一次下发 */
export const clientDeptMoveSchema = z.object({
	id: z.string().min(1),
	/** 目标父部门；null 表示移到组织内根级 */
	parentId: z.string().min(1).nullable(),
	/** 目标父节点下完整的同级顺序（必须含自身） */
	siblingOrderIds: z.array(z.string().min(1)).min(1),
});
