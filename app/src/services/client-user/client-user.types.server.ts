/**
 * 客户端用户对外形态与宿主契约：记录 / 列表项 / 入参 / 简要资料 / 归属展示字段 / 钩子
 */
import type { z } from "zod";
import type { clientUser } from "#/db/schema";
import type {
	clientUserCreateSchema,
	clientUserListSchema,
	clientUserUpdateSchema,
} from "./client-user.schemas";

export type ClientUserRecord = Omit<
	typeof clientUser.$inferSelect,
	"passwordHash" | "deletedAt"
>;

/** 用户部门归属：部门集合 + 主部门 + 展示用名称（组织名由主部门推导） */
export interface ClientUserDeptFields {
	deptIds: string[];
	primaryDeptId: string | null;
	deptNames: string[];
	primaryDeptName: string | null;
	orgName: string | null;
}

/** 客户端用户列表项（含角色名称与部门归属） */
export interface ClientUserListItem
	extends ClientUserRecord,
		ClientUserDeptFields {
	roleNames: string[];
}

/** 新建客户端用户入参（schema 单一来源） */
export type CreateClientUserInput = z.infer<typeof clientUserCreateSchema>;

/** 更新客户端用户入参（不含 id，id 由服务层独立参数传递） */
export type UpdateClientUserInput = Omit<
	z.infer<typeof clientUserUpdateSchema>,
	"id"
>;

/** 客户端用户列表查询参数 */
export type ClientUserListParams = z.infer<typeof clientUserListSchema>;

/**
 * 用户归属变更钩子：表单数据范围按键「用户」解析且缓存不含角色/部门，
 * 故归属或会员关系变化后需通知宿主失效。本模块不反向依赖表单引擎。
 */
export interface ClientUserHooks {
	/** 角色分配、部门归属或账号删除后：缓存的数据范围条件失效 */
	onUserAccessChanged?: () => void;
}

/**
 * 客户端用户简要资料：供「只存 userId 的只读数据」（埋点事件、审计记录等）展示可读标识
 *
 * 与列表项的区别：不带角色、不含角色计算，一次批量取回多行，供表格一页共用。
 */
export interface ClientUserBrief {
	id: string;
	/** 用户名：唯一且人类可读，作为展示主标识 */
	username: string;
	/** 邮箱：无联系方式查看权限时为 null（不返回半遮掉的残值） */
	email: string | null;
	status: string;
	/** 是否已软删除：已注销用户仍需显示用户名，不能当作解析失败 */
	isDeleted: boolean;
	createdAt: Date;
	lastLoginAt: Date | null;
}
