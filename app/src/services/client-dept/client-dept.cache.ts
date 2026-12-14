/**
 * 客户端部门缓存实例：key 固定为全集（部门数量少，全量缓存不按组织分片）
 * 仅允许 src/services/client-dept/client-dept.query.server.ts 直接操作
 *
 * 只缓存结构行：成员数随用户侧变动（归属调整、用户删除）而变化，不纳入缓存，读取时实时聚合。
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";
import type { DeptTreeNodeInput } from "./client-dept.tree";

/**
 * 部门行（缓存形态）
 *
 * 时间列为 ISO 字符串：缓存值经 JSON 往返，Date 不保留类型；读取处经 `new Date()` 还原对外形态。
 */
export interface CachedClientDept extends DeptTreeNodeInput {
	leaderUserId: string | null;
	description: string | null;
	createdAt: string;
	updatedAt: string;
}

/** 全集缓存键 */
export const CLIENT_DEPT_ALL_KEY = "all";

/** 客户端部门缓存的 TTL（秒）：5 分钟，部门为低频结构数据 */
export const CLIENT_DEPT_CACHE_TTL = 300;

/** 客户端部门缓存实例 */
export const clientDeptCache = namespaceCache<CachedClientDept[]>(
	CACHE_NAMESPACE.clientDept,
);
