/**
 * 客户端组织缓存实例：key 固定为全集（组织数量少，全量缓存不按 id 分片）
 * 仅允许 src/services/client-org/client-org.server.ts 直接操作
 */
import { MemoryCache } from "@fsdx/lib/cache";

/** 组织行：缓存值与服务层对外形态一致（不含 deletedAt） */
export interface CachedClientOrg {
	id: string;
	code: string;
	name: string;
	description: string | null;
	sortOrder: number;
	createdAt: Date;
	updatedAt: Date;
}

/** 全集缓存键 */
export const CLIENT_ORG_ALL_KEY = "all";

/** 客户端组织缓存实例 */
export const clientOrgCache = new MemoryCache<CachedClientOrg[]>({
	defaultTTL: 5 * 60 * 1000,
});
