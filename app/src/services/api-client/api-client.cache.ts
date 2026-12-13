/**
 * 接入应用的进程内缓存（本模块独占实例，外部经导出函数访问）
 *
 * - tokenAttemptCache：换取令牌端点失败计数（client_id + IP，1 分钟窗口）
 * - lastUsedWriteCache：最近使用时间的落库节流（同一应用 1 分钟内只写一次）
 */

import { MemoryCache } from "@fsdx/lib/cache";

/** 换取令牌失败计数窗口：1 分钟 */
const TOKEN_FAILURE_WINDOW_MS = 60_000;

/** 换取令牌失败计数（键为 client_id + IP） */
export const tokenAttemptCache = new MemoryCache<number>({
	defaultTTL: TOKEN_FAILURE_WINDOW_MS,
});

/** 最近使用时间的落库节流窗口：1 分钟（高频调用不每请求写库） */
const LAST_USED_WRITE_WINDOW_MS = 60_000;

/** 最近使用时间节流标记（键为应用 id） */
export const lastUsedWriteCache = new MemoryCache<number>({
	defaultTTL: LAST_USED_WRITE_WINDOW_MS,
});
