/**
 * 换取令牌端点的失败频控
 *
 * 端点无鉴权且可被无限重放，按 client_id + IP 计失败次数：超限直接拒绝，
 * 避免把暴力枚举写进错误日志、也避免无效请求持续打库。
 */

import { runExclusive } from "#/shared-services/cache";
import {
	TOKEN_FAILURE_WINDOW_SECONDS,
	tokenAttemptCache,
} from "./api-client.cache";

/** 窗口内允许的失败次数 */
const MAX_FAILURES = 10;

/** 是否已超限 */
export async function isTokenAttemptLimited(key: string): Promise<boolean> {
	return ((await tokenAttemptCache.getItem(key)) ?? 0) >= MAX_FAILURES;
}

/** 记一次失败（每次写入重置窗口） */
export async function recordTokenFailure(key: string): Promise<void> {
	await runExclusive(`token-attempt:${key}`, async () => {
		const count = (await tokenAttemptCache.getItem(key)) ?? 0;
		await tokenAttemptCache.setItem(key, count + 1, {
			ttl: TOKEN_FAILURE_WINDOW_SECONDS,
		});
	});
}

/** 成功后清零 */
export async function clearTokenFailures(key: string): Promise<void> {
	await tokenAttemptCache.removeItem(key);
}
