/**
 * 管理员用户缓存实例：key = userId
 * 仅允许 src/services/admin-auth/admin-auth.server.ts 直接操作
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 缓存的管理员用户信息 */
export interface CachedAdminUser {
	id: string;
	username: string;
	email: string;
	avatar: string | null;
	isRoot: boolean;
	adminRoleIds: string[];
	status: string;
}

/** 管理员用户缓存的 TTL（秒）：5 分钟，避免鉴权链路频繁查库 */
export const ADMIN_USER_CACHE_TTL = 300;

/** 管理员用户缓存实例 */
export const adminUserCache = namespaceCache<CachedAdminUser>(
	CACHE_NAMESPACE.adminUser,
);
