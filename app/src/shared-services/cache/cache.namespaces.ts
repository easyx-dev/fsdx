/**
 * 缓存命名空间注册表：key 只在命名空间内唯一，跨命名空间互不可见
 *
 * 命名空间与各自的实例文件一一对应（`src/services/<module>/<module>.cache.ts`），
 * 增删时同步维护本表；持久化判据见 DURABLE_NAMESPACES。
 */

/** 缓存命名空间常量 */
export const CACHE_NAMESPACE = {
	/** 系统配置全量列表 */
	config: "config",
	/** 系统配置的 content_translation 翻译 */
	configTranslation: "config-translation",
	/** 字典条目（按 slug 分片） */
	dict: "dict",
	/** UI 文案翻译（按 locale 分片） */
	i18nUi: "i18n-ui",
	/** 埋点元事件名校验 */
	trackEventMeta: "track-event-meta",
	/** 埋点元属性键与数据类型 */
	trackPropertyMeta: "track-property-meta",
	/** 管理员用户鉴权档案 */
	adminUser: "admin-user",
	/** 客户端用户鉴权档案 */
	clientUser: "client-user",
	/** 客户端组织全量列表 */
	clientOrg: "client-org",
	/** 客户端部门全量列表 */
	clientDept: "client-dept",
	/** 接入应用换取令牌的失败计数 */
	apiClientTokenAttempt: "api-client-token-attempt",
	/** 接入应用最近使用时间的落库节流标记 */
	apiClientLastUsed: "api-client-last-used",
	/** 仪表盘访问流量摘要 */
	dashboardTraffic: "dashboard-traffic",
	/** 仪表盘资源趋势 */
	dashboardResourceTrend: "dashboard-resource-trend",
	/** 仪表盘高风险操作摘要 */
	dashboardRiskOps: "dashboard-risk-ops",
	/** 仪表盘运行日志错误摘要 */
	dashboardErrorSummary: "dashboard-error-summary",
	/** 存储目录占用探测结果 */
	systemMetricStorage: "system-metric-storage",
	/** 数据库占用探测结果 */
	systemMetricDb: "system-metric-db",
	/** 最近一次系统采样 */
	systemMetricLatest: "system-metric-latest",
	/** 外部系统调用策略 */
	externalPolicy: "external-policy",
	/** 埋点 per-session 频控计数 */
	rateLimitTrack: "ratelimit-track",
	/** 图片验证码获取限流计数 */
	rateLimitCaptchaImage: "ratelimit-image",
	/** 验证码发送限流计数 */
	rateLimitCaptchaSend: "ratelimit-send",
	/** 验证码试错计数 */
	rateLimitVerify: "ratelimit-verify",
	/** 表单数据权限解析结果（业务模块登记，基座不感知） */
	formScope: "form-scope",
} as const;

/** 缓存命名空间 */
export type CacheNamespace =
	(typeof CACHE_NAMESPACE)[keyof typeof CACHE_NAMESPACE];

/**
 * 可落盘（`CACHE_DRIVER=fs`）的命名空间
 *
 * 准入判据：**无 TTL 且启动时全量重载**。落盘数据在重启后先于首次请求被读到，
 * 若靠 TTL 兜底或懒加载，会读到比数据库更旧的内容；fs 驱动也不支持 TTL。
 */
export const DURABLE_NAMESPACES: readonly CacheNamespace[] = [
	CACHE_NAMESPACE.config,
	CACHE_NAMESPACE.dict,
	CACHE_NAMESPACE.trackEventMeta,
	CACHE_NAMESPACE.trackPropertyMeta,
];
