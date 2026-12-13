/**
 * 系统配置缓存实例：configCache（全量配置列表）+ configTranslationCache（配置翻译）
 * 仅允许 src/shared-services/config/config.server.ts 直接操作
 * 跨 bundle 一致性由 shared-services/cache 的进程级单例承担，键无需再按调用方区分
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 缓存的系统配置条目（按需扩展字段） */
export interface CachedConfig {
	id: string;
	key: string;
	value: string;
	clientVisible: boolean;
	/** 敏感配置标记：缓存内存密文，读取时解密 */
	isSecret: boolean;
}

/** 全量配置列表的缓存键 */
export const CONFIG_ALL_KEY = "all";

/** 系统配置缓存实例：全量缓存配置列表 */
export const configCache = namespaceCache<CachedConfig[]>(
	CACHE_NAMESPACE.config,
);

/** 系统配置的翻译缓存：key = locale，value = { entityId: translatedValue } */
export const configTranslationCache = namespaceCache<Record<string, string>>(
	CACHE_NAMESPACE.configTranslation,
);
