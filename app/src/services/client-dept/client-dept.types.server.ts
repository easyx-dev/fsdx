/**
 * 客户端部门对外形态与宿主契约：记录 / 入参 / 合并树节点 / 钩子
 */
import type { z } from "zod";
import type { CachedClientDept } from "./client-dept.cache";
import type {
	clientDeptCreateSchema,
	clientDeptMoveSchema,
	clientDeptUpdateSchema,
} from "./client-dept.schemas";

/** 部门记录（服务层对外形态，不含 deletedAt；时间列为 Date） */
export type ClientDeptRecord = Omit<
	CachedClientDept,
	"createdAt" | "updatedAt"
> & {
	createdAt: Date;
	updatedAt: Date;
};

/** 新建部门入参（schema 单一来源） */
export type CreateClientDeptInput = z.infer<typeof clientDeptCreateSchema>;

/** 更新部门入参（不含 id，id 由服务层独立参数传递） */
export type UpdateClientDeptInput = Omit<
	z.infer<typeof clientDeptUpdateSchema>,
	"id"
>;

/** 移动部门入参 */
export type MoveClientDeptInput = z.infer<typeof clientDeptMoveSchema>;

/** 树节点类型：组织节点为分组容器，部门节点才是可归属实体 */
export type OrgTreeNodeKind = "org" | "dept";

/** 左栏树与部门选择器共用的合并树节点 */
export interface ClientOrgTreeNode {
	/** 节点唯一键（组织与部门 id 不重叠，直接取各自 id） */
	key: string;
	kind: OrgTreeNodeKind;
	id: string;
	/** 部门所属组织；组织节点即自身 id */
	orgId: string;
	name: string;
	code: string;
	parentId: string | null;
	/** 物化路径；组织节点无路径 */
	path: string | null;
	sortOrder: number;
	/** 成员数：组织为组织内去重人数，部门为直属人数 */
	memberCount: number;
	/** 全路径名称（上级 / 下级）；组织节点即自身名称，供界面标识当前节点位置 */
	pathNames: string;
	/** 部门负责人 id 与用户名（组织节点恒为 null） */
	leaderUserId: string | null;
	leaderName: string | null;
	/** 说明：供编辑表单回填 */
	description: string | null;
	children: ClientOrgTreeNode[];
}

/**
 * 部门变更钩子：表单数据权限依赖部门树与归属，由宿主（bootstrap）注入，
 * 本模块不反向依赖表单引擎——删除/换父/新增后需要的外部失效与引用清理都在这里外抛。
 */
export interface ClientDeptHooks {
	/** 部门树变化（新增 / 换父）后：数据权限的可用部门集合失效 */
	onDeptTreeChanged?: () => void;
	/** 部门删除后：清理外部配置中的部门引用，返回清理计数供审计日志使用 */
	onDeptRemoved?: (
		deptId: string,
	) => Promise<{ roleRules: number; overrides: number } | undefined>;
}
