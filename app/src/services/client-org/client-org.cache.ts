/**
 * 客户端组织缓存实例：key 固定为全集（组织数量少，全量缓存不按 id 分片）
 * 仅允许 src/services/client-org/client-org.server.ts 直接操作
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/**
 * 组织行（缓存形态）
 *
 * 时间列为 ISO 字符串：缓存值经 JSON 往返，Date 不保留类型；读取处经 `new Date()` 还原对外形态。
 */
export interface CachedClientOrg {
	id: string;
	code: string;
	name: string;
	description: string | null;
	sortOrder: number;
	createdAt: string;
	updatedAt: string;
}

/** 全集缓存键 */
export const CLIENT_ORG_ALL_KEY = "all";

/** 客户端组织缓存的 TTL（秒）：5 分钟，组织为低频结构数据 */
export const CLIENT_ORG_CACHE_TTL = 300;

/** 客户端组织缓存实例 */
export const clientOrgCache = namespaceCache<CachedClientOrg[]>(
	CACHE_NAMESPACE.clientOrg,
);
