/**
 * 字典缓存实例：key = dictSlug，value = { itemValue: { label, color } }
 * 仅允许 src/shared-services/dict/dict.server.ts 直接操作
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 字典条目缓存信息 */
export interface DictItemCache {
	label: string;
	color?: string | null;
}

/** 字典缓存实例（无 TTL：字典变更由 CRUD 全量重载刷新） */
export const dictCache = namespaceCache<Record<string, DictItemCache>>(
	CACHE_NAMESPACE.dict,
);
