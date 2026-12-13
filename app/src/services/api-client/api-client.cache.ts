/**
 * 接入应用的进程内缓存（本模块独占命名空间，外部经导出函数访问）
 *
 * - tokenAttemptCache：换取令牌端点失败计数（client_id + IP，1 分钟窗口）
 * - lastUsedWriteCache：最近使用时间的落库节流（同一应用 1 分钟内只写一次）
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 换取令牌失败计数窗口（秒） */
export const TOKEN_FAILURE_WINDOW_SECONDS = 60;

/** 换取令牌失败计数（键为 client_id + IP） */
export const tokenAttemptCache = namespaceCache<number>(
	CACHE_NAMESPACE.apiClientTokenAttempt,
);

/** 最近使用时间落库节流窗口（秒）：高频调用不每请求写库 */
export const LAST_USED_WRITE_WINDOW_SECONDS = 60;

/** 最近使用时间节流标记（键为应用 id） */
export const lastUsedWriteCache = namespaceCache<number>(
	CACHE_NAMESPACE.apiClientLastUsed,
);
