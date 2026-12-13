/**
 * 缓存访问入口：按命名空间取 unstorage 视图
 *
 * 业务代码只经 `namespaceCache` 访问缓存——禁止直接 import unstorage（驱动与挂载只在本模块装配），
 * 也禁止跨命名空间读写；命名空间的读写方（所属模块）见各 `<module>.cache.ts`。
 */
import { prefixStorage, type Storage, type StorageValue } from "unstorage";
import type { CacheNamespace } from "./cache.namespaces";
import { CACHE_KEY_PREFIX, getCacheStorage } from "./cache.storage.server";

export { runExclusive } from "./cache.mutex";
export {
	CACHE_NAMESPACE,
	type CacheNamespace,
	DURABLE_NAMESPACES,
} from "./cache.namespaces";
export {
	disposeCacheStorage,
	getCacheStorage,
	resetCacheStorage,
} from "./cache.storage.server";

/**
 * 取命名空间视图：键在命名空间内唯一，跨命名空间互不可见
 *
 * 读未命中返回 `null`；带 TTL 的命名空间在写入时传 `{ ttl: <秒> }`。
 */
export function namespaceCache<T extends StorageValue>(
	namespace: CacheNamespace,
): Storage<T> {
	return prefixStorage<T>(getCacheStorage(), `${CACHE_KEY_PREFIX}${namespace}`);
}

/**
 * 清空一个命名空间（逐键删除）
 *
 * 不能用 `storage.clear()`：unstorage 的 `clear(base)` 只清「挂在 base 之下的子挂载」，
 * 根驱动里以 base 为前缀的键不会被清（记忆驱动更是直接忽略 base）。逐键删除与驱动无关，
 * 且传入 mock 实例时同样生效。
 */
export async function clearNamespace(cache: {
	getKeys: () => Promise<string[]>;
	removeItem: (key: string) => Promise<void>;
}): Promise<void> {
	const keys = await cache.getKeys();
	await Promise.all(keys.map((key) => cache.removeItem(key)));
}
