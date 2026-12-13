/**
 * 外部系统策略缓存：按 system code 懒加载 external_target 档案
 *
 * 调用侧每一步都要读策略（超时 / 重试 / 采集级别 / 告警），走库会把记录层变成热点，
 * 故按 TTL 缓存；未登记的 system 返回默认策略并同样缓存，避免每次都查库。
 * 档案变更（管理端保存 / 删除）必须调用 `invalidateExternalTargetPolicy` 立刻失效。
 */

import { eq, isNull } from "drizzle-orm";
import {
	DEFAULT_EXTERNAL_TARGET_POLICY,
	EXTERNAL_MAX_ATTEMPTS,
	EXTERNAL_RETRY_BASE_SECONDS,
	EXTERNAL_RETRY_MAX_SECONDS,
	EXTERNAL_TIMEOUT_MS,
	RETRYABLE_ERROR_KINDS,
} from "#/constants/external-call";
import { db } from "#/db/index";
import { externalTarget } from "#/db/schema";
import {
	CACHE_NAMESPACE,
	clearNamespace,
	namespaceCache,
} from "#/shared-services/cache";
import { logger } from "#/shared-services/logger";
import type { ExternalTargetPolicy } from "#/types/external-call";

/** 策略缓存 TTL（秒）：档案是低频配置，管理端保存时走显式失效 */
const POLICY_CACHE_TTL = 300;

/** 外部系统策略缓存实例（跨 bundle 共用同一存储，入口与 SSR 看到同一份） */
const policyCache = namespaceCache<ExternalTargetPolicy>(
	CACHE_NAMESPACE.externalPolicy,
);

/** 把档案行合并为运行时策略（缺项回落模块常量） */
function toPolicy(
	row: typeof externalTarget.$inferSelect,
): ExternalTargetPolicy {
	const retryable = row.retryPolicy?.retryableKinds;
	return {
		code: row.code,
		registered: true,
		timeoutMs: row.timeoutMs ?? EXTERNAL_TIMEOUT_MS,
		maxAttempts: row.maxAttempts ?? EXTERNAL_MAX_ATTEMPTS,
		capture: row.capture,
		alertOnFailure: row.alertOnFailure,
		silenceWindowSeconds: row.silenceWindowSeconds,
		injectTraceparent: row.injectTraceparent,
		injectIdempotencyKey: row.injectIdempotencyKey,
		// 档案只能收窄可重试集合：仍限定在全局可重试归因之内
		retryableKinds: retryable
			? RETRYABLE_ERROR_KINDS.filter((kind) => retryable.includes(kind))
			: RETRYABLE_ERROR_KINDS,
		baseSeconds: row.retryPolicy?.baseSeconds ?? EXTERNAL_RETRY_BASE_SECONDS,
		maxSeconds: row.retryPolicy?.maxSeconds ?? EXTERNAL_RETRY_MAX_SECONDS,
	};
}

/**
 * 读取外部系统策略（懒加载：命中即返回，未命中查库后回填）
 * 停用或未登记的 system 走默认策略——记录层不因配置缺失而丢记录。
 *
 * 查库失败同样回落默认策略：本函数在**每一个**采集入口的最前面被 await，
 * 一旦让它抛错，观测设施就会把「策略读不到」升级成业务调用失败
 * （fire-and-forget 路径上更会变成未处理拒绝）。
 */
export async function getExternalTargetPolicy(
	system: string,
): Promise<ExternalTargetPolicy> {
	const cached = await policyCache.getItem(system);
	if (cached) return cached;

	try {
		const [row] = await db
			.select()
			.from(externalTarget)
			.where(eq(externalTarget.code, system))
			.limit(1);

		const policy =
			row?.enabled && !row.deletedAt
				? toPolicy(row)
				: { ...DEFAULT_EXTERNAL_TARGET_POLICY, code: system };
		await policyCache.setItem(system, policy, { ttl: POLICY_CACHE_TTL });
		return policy;
	} catch (err) {
		// 不缓存失败结果：下次调用重新读库，避免一次抖动把默认值钉住 5 分钟
		logger.warn({ err, system }, "外部系统策略读取失败，本次使用默认策略");
		return { ...DEFAULT_EXTERNAL_TARGET_POLICY, code: system };
	}
}

/** 失效策略缓存：传 code 只清该条，不传清空全部（档案批量变更后使用） */
export async function invalidateExternalTargetPolicy(
	code?: string,
): Promise<void> {
	if (code) {
		await policyCache.removeItem(code);
		return;
	}
	await clearNamespace(policyCache);
}

/** 已登记且启用的外部系统 code 列表（供管理端筛选下拉与校验） */
export async function listEnabledTargetCodes(): Promise<string[]> {
	const rows = await db
		.select({ code: externalTarget.code })
		.from(externalTarget)
		.where(isNull(externalTarget.deletedAt));
	return rows.map((row) => row.code);
}
