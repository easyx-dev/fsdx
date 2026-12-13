/**
 * 客户端用户缓存实例：key = userId
 * 仅允许 src/services/client-auth/client-auth.server.ts 直接操作
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 缓存的客户端用户信息 */
export interface CachedClientUser {
	id: string;
	username: string;
	email: string;
	avatar: string | null;
	clientRoleIds: string[];
	status: string;
}

/** 客户端用户缓存的 TTL（秒）：5 分钟，避免鉴权链路频繁查库 */
export const CLIENT_USER_CACHE_TTL = 300;

/** 客户端用户缓存实例 */
export const clientUserCache = namespaceCache<CachedClientUser>(
	CACHE_NAMESPACE.clientUser,
);
