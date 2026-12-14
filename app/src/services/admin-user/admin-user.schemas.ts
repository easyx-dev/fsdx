/**
 * 管理端用户（admin_user）zod schema：单一来源
 */
import { z } from "zod";
import { listSchema, userStatusSchema } from "#/validators/common.schemas";

/** 管理员列表查询：通用分页 / 排序参数 + 关键词 + 页头筛选（账号状态 / 角色） */
export const adminUserListSchema = listSchema.extend({
	/** 账号状态（页头筛选） */
	status: userStatusSchema.optional(),
	/** 角色筛选：命中任一角色即入选（页头筛选，多选） */
	roleIds: z.array(z.string().min(1)).optional(),
});

/** 新建管理员 */
export const adminUserCreateSchema = z.object({
	username: z.string().min(1).max(50),
	email: z.string().email().max(255),
	password: z.string().min(6).max(100),
	adminRoleIds: z.array(z.string().min(1)).min(1, "至少分配一个角色"),
});

/** 更新管理员 */
export const adminUserUpdateSchema = z.object({
	id: z.string().min(1),
	username: z.string().min(1).max(50).optional(),
	email: z.string().email().max(255).optional(),
	adminRoleIds: z
		.array(z.string().min(1))
		.min(1, "至少分配一个角色")
		.optional(),
	/** 账号状态：鉴权链以 status !== "active" 判定停用，故此处必须约束枚举 */
	status: userStatusSchema.optional(),
});

/** 通过 id 删除/查询管理员 */
export const idSchema = z.object({ id: z.string().min(1) });

/** 重置管理员密码 */
export const resetPwdSchema = z.object({
	id: z.string().min(1),
	password: z.string().min(6).max(100),
});
