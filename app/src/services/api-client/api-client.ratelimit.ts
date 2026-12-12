/**
 * 换取令牌端点的失败频控
 *
 * 端点无鉴权且可被无限重放，按 client_id + IP 计失败次数：超限直接拒绝，
 * 避免把暴力枚举写进错误日志、也避免无效请求持续打库。
 */

import { MemoryCache } from "@fsdx/lib/cache";

/** 窗口内允许的失败次数 */
const MAX_FAILURES = 10;

/** 失败计数窗口：1 分钟 */
const WINDOW_MS = 60_000;

/** 失败计数缓存（键为 client_id + IP） */
const failureCounter = new MemoryCache<number>({ defaultTTL: WINDOW_MS });

/** 是否已超限 */
export function isTokenAttemptLimited(key: string): boolean {
	return (failureCounter.get(key) ?? 0) >= MAX_FAILURES;
}

/** 记一次失败 */
export function recordTokenFailure(key: string): void {
	failureCounter.set(key, (failureCounter.get(key) ?? 0) + 1);
}

/** 成功后清零 */
export function clearTokenFailures(key: string): void {
	failureCounter.delete(key);
}
