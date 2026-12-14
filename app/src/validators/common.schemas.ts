/**
 * 公共 Zod Schema：管理端 CRUD 列表页与通用态操作共用的校验 schema（单一来源）
 *
 * 列表 SFn 一律以 `listSchema` 为基座 `.extend({...})` 追加业务筛选字段，
 * 保证分页 / 每页条数 / 关键词 / 排序参数全链路一致——`pageSize` 必须能透传到服务层，
 * 否则前端每页条数控件将成为无效控件。
 */
import { z } from "zod";

/** ID 校验（删除 / 单项操作复用） */
export const idSchema = z.object({ id: z.string().min(1) });

/** 排序方向（列表查询参数 sortOrder） */
export const sortDirectionSchema = z.enum(["ascend", "descend"]).optional();

/**
 * 账号状态：管理端与客户端用户共用 `user_status` 字典（取值见 admin-constants 的预置字典），
 * 鉴权链以 `status !== "active"` 判定停用，故取值必须在 schema 层约束为枚举——放通用层避免两侧各写一份
 */
export const USER_STATUSES = ["active", "disabled"] as const;

/** 账号状态 schema（两类用户的列表筛选与创建 / 更新共用同一来源） */
export const userStatusSchema = z.enum(USER_STATUSES);

/** 账号状态取值域：客户端页头的筛选类型据此派生，避免各处再写一遍字面量联合 */
export type UserStatus = (typeof USER_STATUSES)[number];

/** 重置密码校验 */
export const resetPwdSchema = z.object({
	id: z.string().min(1),
	password: z.string().min(6).max(100),
});

/**
 * 通用列表查询参数基座
 *
 * 分页参数在此统一设界（页码从 1 起、每页 1–100 条），避免各列表 SFn 各自把关；
 * 服务层仍需按自身上限二次钳制。
 */
export const listSchema = z.object({
	page: z.number().int().min(1).optional(),
	pageSize: z.number().int().min(1).max(100).optional(),
	keyword: z.string().optional(),
	sortField: z.string().optional(),
	sortOrder: sortDirectionSchema,
});

/**
 * 排序权重单字段更新（列表内联编辑）
 * 仅更新一个字段，避免复用整表更新把表单其他字段一起回写
 */
export const sortOrderUpdateSchema = z.object({
	id: z.string().min(1),
	sortOrder: z.number().int().min(0).max(9999),
});

/** 发布状态单字段更新（列表内联开关） */
export const togglePublishedSchema = z.object({
	id: z.string().min(1),
	isPublished: z.boolean(),
});
