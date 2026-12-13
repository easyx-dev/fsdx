/**
 * 换取令牌端点的失败频控
 *
 * 端点无鉴权且可被无限重放，按 client_id + IP 计失败次数：超限直接拒绝，
 * 避免把暴力枚举写进错误日志、也避免无效请求持续打库。
 */

import { tokenAttemptCache } from "./api-client.cache";

/** 窗口内允许的失败次数 */
const MAX_FAILURES = 10;

/** 是否已超限 */
export function isTokenAttemptLimited(key: string): boolean {
	return (tokenAttemptCache.get(key) ?? 0) >= MAX_FAILURES;
}

/** 记一次失败 */
export function recordTokenFailure(key: string): void {
	tokenAttemptCache.set(key, (tokenAttemptCache.get(key) ?? 0) + 1);
}

/** 成功后清零 */
export function clearTokenFailures(key: string): void {
	tokenAttemptCache.delete(key);
}
