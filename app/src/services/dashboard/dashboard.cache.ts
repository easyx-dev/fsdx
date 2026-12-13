/**
 * 仪表盘缓存实例
 * 归属：dashboardTrafficCache / dashboardResourceTrendCache / dashboardRiskOpsCache 仅由
 *   dashboard.overview.server 操作；dashboardErrorSummaryCache 仅由 dashboard.logs.server 操作
 *
 * 说明：缓存内容均为全局聚合数据，与访问者身份无关，故权限门控在缓存读取之外进行，
 * 缓存键仅取时间范围，不含权限维度
 */

import type { SystemMetricHistory } from "#/services/system-metric/system-metric.types";
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";
import type {
	DashboardErrorSummary,
	DashboardRiskOps,
	DashboardTraffic,
} from "./dashboard.types";

/** 常规聚合缓存 TTL（秒）：1 分钟，平衡新鲜度与查询成本 */
export const DASHBOARD_CACHE_TTL = 60;

/** 日志摘要缓存 TTL（秒）：5 分钟，日志分析需扫描文件，成本最高 */
export const DASHBOARD_ERROR_SUMMARY_TTL = 300;

/** 访问流量摘要缓存 */
export const dashboardTrafficCache = namespaceCache<DashboardTraffic>(
	CACHE_NAMESPACE.dashboardTraffic,
);

/** 系统资源历史趋势缓存 */
export const dashboardResourceTrendCache = namespaceCache<SystemMetricHistory>(
	CACHE_NAMESPACE.dashboardResourceTrend,
);

/** 高风险操作摘要缓存 */
export const dashboardRiskOpsCache = namespaceCache<DashboardRiskOps>(
	CACHE_NAMESPACE.dashboardRiskOps,
);

/** 运行日志错误摘要缓存 */
export const dashboardErrorSummaryCache = namespaceCache<DashboardErrorSummary>(
	CACHE_NAMESPACE.dashboardErrorSummary,
);
