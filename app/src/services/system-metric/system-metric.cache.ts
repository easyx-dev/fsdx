/**
 * 系统监控缓存实例
 * 归属：storageUsageCache / databaseSizeCache 仅由 system-metric.inspect.server 操作；
 * latestSampleCache 仅由 system-metric.server 操作
 *
 * 跨 bundle 一致性由 shared-services/cache 的进程级单例承担（采样任务写、Server Function 读）
 */
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";
import type {
	DatabaseSizes,
	StorageUsage,
	SystemMetricSample,
} from "./system-metric.types";

/** 存储目录占用缓存（按需统计结果，写入时按需传 TTL） */
export const storageUsageCache = namespaceCache<StorageUsage>(
	CACHE_NAMESPACE.systemMetricStorage,
);

/** 数据库占用缓存（按需统计结果，写入时按需传 TTL） */
export const databaseSizeCache = namespaceCache<DatabaseSizes>(
	CACHE_NAMESPACE.systemMetricDb,
);

/** 最近一次采样缓存（供实时快照读取依赖健康等慢指标，避免轮询触发探测） */
export const latestSampleCache = namespaceCache<SystemMetricSample>(
	CACHE_NAMESPACE.systemMetricLatest,
);
