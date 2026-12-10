/**
 * 客户端部门缓存实例：key 固定为全集（部门数量少，全量缓存不按组织分片）
 * 仅允许 src/services/client-dept/client-dept.server.ts 直接操作
 *
 * 只缓存结构行：成员数随用户侧变动（归属调整、用户删除）而变化，不纳入缓存，读取时实时聚合。
 */
import { MemoryCache } from "@fsdx/lib/cache";
import type { DeptTreeNodeInput } from "./client-dept.tree";

/** 部门行：缓存值与服务层对外形态一致（不含 deletedAt） */
export interface CachedClientDept extends DeptTreeNodeInput {
	leaderUserId: string | null;
	description: string | null;
	createdAt: Date;
	updatedAt: Date;
}

/** 全集缓存键 */
export const CLIENT_DEPT_ALL_KEY = "all";

/** 客户端部门缓存实例 */
export const clientDeptCache = new MemoryCache<CachedClientDept[]>({
	defaultTTL: 5 * 60 * 1000,
});
