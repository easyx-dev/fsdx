/**
 * 数据权限解析结果缓存实例：key = definitionId + userId
 *
 * 解析结果依赖角色配置、部门归属与部门子树，任一变更都须显式失效；
 * TTL 仅作兜底，不承担一致性责任。
 * 仅允许 src/services/form-engine/form-permission.server.ts 直接操作。
 */
import type { DataScopeCondition } from "@fsdx/form-engine/schema";
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 数据权限解析缓存的兜底 TTL（秒）：一致性由显式失效保证 */
export const FORM_SCOPE_CACHE_TTL = 60;

/** 数据权限解析缓存实例 */
export const formDataScopeCache = namespaceCache<DataScopeCondition>(
	CACHE_NAMESPACE.formScope,
);
