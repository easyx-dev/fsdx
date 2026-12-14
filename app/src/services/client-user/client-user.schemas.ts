/**
 * 客户端用户（client_user）zod schema：单一来源
 */
import { z } from "zod";
import { listSchema, userStatusSchema } from "#/validators/common.schemas";

/**
 * 客户端用户列表查询：通用分页 / 排序参数 + 组织与部门筛选 + 列头漏斗（状态 / 邮箱验证 / 角色）
 *
 * `deptId` 未给定时 `includeSubDepts` 无意义，故由服务层仅在给出部门时展开子树。
 */
export const clientUserListSchema = listSchema.extend({
	/** 按组织筛选（命中该组织下任一部门的成员） */
	orgId: z.string().min(1).optional(),
	/** 按部门筛选（任一部门命中语义） */
	deptId: z.string().min(1).optional(),
	/** 部门筛选是否含下级部门 */
	includeSubDepts: z.boolean().optional(),
	/** 账号状态（状态列头漏斗） */
	status: userStatusSchema.optional(),
	/** 邮箱验证状态（邮箱验证列头漏斗） */
	emailVerified: z.boolean().optional(),
	/** 角色筛选：命中任一角色即入选（角色列头漏斗，多选） */
	roleIds: z.array(z.string().min(1)).optional(),
});

/** 部门归属：可选（允许暂未归属任何部门） */
const deptIdsSchema = z.array(z.string().min(1)).optional();
const primaryDeptIdSchema = z.string().min(1).nullable().optional();
/** 直属上级：人员汇报线，审批「发起人上级」规则依赖 */
const leaderUserIdSchema = z.string().min(1).nullable().optional();

/** 新建客户端用户 */
export const clientUserCreateSchema = z.object({
	username: z.string().min(1).max(50),
	email: z.string().email().max(255),
	password: z.string().min(6).max(100),
	clientRoleIds: z.array(z.string().min(1)).optional(),
	deptIds: deptIdsSchema,
	primaryDeptId: primaryDeptIdSchema,
	leaderUserId: leaderUserIdSchema,
});

/** 更新客户端用户 */
export const clientUserUpdateSchema = z.object({
	id: z.string().min(1),
	username: z.string().min(1).max(50).optional(),
	email: z.string().email().max(255).optional(),
	/** 账号状态：鉴权链以 status !== "active" 判定停用，故此处必须约束枚举 */
	status: userStatusSchema.optional(),
	emailVerified: z.boolean().optional(),
	clientRoleIds: z.array(z.string().min(1)).optional(),
	/** 给出即整体替换部门归属；不给则不改动归属 */
	deptIds: deptIdsSchema,
	primaryDeptId: primaryDeptIdSchema,
	leaderUserId: leaderUserIdSchema,
});

/** 通过 id 获取/删除单条客户端用户 */
export const idSchema = z.object({ id: z.string().min(1) });

/** 重置客户端用户密码 */
export const resetPwdSchema = z.object({
	id: z.string().min(1),
	password: z.string().min(6).max(100),
});

/** 部门成员归属操作的共同入参（批量添加 / 移出成员） */
export const clientUserDeptMembersSchema = z.object({
	deptId: z.string().min(1),
	userIds: z.array(z.string().min(1)).min(1),
});

/** 切换主部门 */
export const clientUserPrimaryDeptSchema = z.object({
	userId: z.string().min(1),
	deptId: z.string().min(1),
});
