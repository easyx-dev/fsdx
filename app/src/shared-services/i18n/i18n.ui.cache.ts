/**
 * UI 翻译缓存实例：key = locale，value = { 中文文本: 翻译 }
 * 仅允许 src/shared-services/i18n/i18n.ui.server.ts 直接操作
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** UI 翻译缓存实例（无 TTL：文案变更由写路径失效后懒加载重建） */
export const uiTranslationCache = namespaceCache<Record<string, string>>(
	CACHE_NAMESPACE.i18nUi,
);
