/**
 * 埋点事件服务层入口：事件上报缓冲写入 + 各子模块统一导出（barrel）
 * 事件校验/频控/时间钳制 → track.validate；元数据管理 → track.meta；查询分析 → track.analytics
 */
import { BatchWriter, type BatchWriterEvent } from "@fsdx/lib/batch-writer";
import { db } from "#/db/index";
import { trackEvent as trackEventTable } from "#/db/schema";
import { logger } from "#/shared-services/logger";
import type { TrackEventInput } from "#/types/track";
import {
	getTrackPropertyDataType,
	isTrackEventNameRegistered,
	isTrackMetaCacheLoaded,
	isTrackPropertyKeyRegistered,
	loadTrackMetaCache,
} from "./track.meta";
import {
	clampTrackEventTime,
	isTrackSessionRateLimited,
	isValidPropertyValue,
} from "./track.validate";

interface TrackEventBufferItem {
	time: Date;
	userId: string | null;
	sessionId: string;
	name: string;
	properties: Record<string, unknown>;
}

/** 包装 batch-writer 事件到 app 日志单例（warn → info 级别告警，error → error 级别） */
const logBatchEvent = (event: BatchWriterEvent): void => {
	if (event.level === "warn") {
		logger.warn(event.message);
	} else {
		logger.error(
			{
				error:
					event.error instanceof Error
						? event.error.message
						: String(event.error),
			},
			event.message,
		);
	}
};

/** 埋点事件批量写入器：满 100 条或 5 秒定时刷新，上限 1000 */
const eventWriter = new BatchWriter<TrackEventBufferItem>({
	logLabel: "埋点事件",
	onEvent: logBatchEvent,
	insertFn: async (batch) => {
		await db.insert(trackEventTable).values(
			batch.map((item) => ({
				time: item.time,
				userId: item.userId,
				sessionId: item.sessionId,
				name: item.name,
				properties: item.properties,
			})),
		);
	},
});

/**
 * 埋点事件入口（浏览器匿名路径）：经 per-session 频控
 * 依次校验：频控 → 事件名 → 属性键 → 属性值类型 → 安全限制，不合法则记录日志后丢弃
 *
 * 校验链要读缓存（KV 异步），故内部异步执行；对外保持「入队即返回」，
 * 失败只记日志——埋点不得影响业务请求。
 */
export async function trackEvent(input: TrackEventInput): Promise<void> {
	await runTrackEvent(input, false);
}

/**
 * 服务端可信事件入口：面向低频可信的服务端调用，跳过匿名 per-session 频控
 * （服务端事件不依赖浏览器会话），其余校验与 trackEvent 一致
 */
export async function trackServerEvent(input: TrackEventInput): Promise<void> {
	await runTrackEvent(input, true);
}

/** 执行校验并入队；异常在此收口，避免漂浮 Promise 变成未处理拒绝 */
async function runTrackEvent(
	input: TrackEventInput,
	skipRateLimit: boolean,
): Promise<void> {
	try {
		await trackEventInternal(input, skipRateLimit);
	} catch (err) {
		logger.warn({ err, name: input.name }, "埋点事件处理失败，已丢弃");
	}
}

/** 埋点事件入队内部实现：skipRateLimit 为 true 时跳过 per-session 频控 */
async function trackEventInternal(
	input: TrackEventInput,
	skipRateLimit: boolean,
): Promise<void> {
	// 频控：单会话超限直接丢弃（服务端可信事件跳过）
	if (!skipRateLimit && (await dropBySessionRateLimit(input))) return;

	const time = resolveEventTime(input);

	// 缓存未就绪时不校验，允许写入（启动阶段兜底）
	if (!isTrackMetaCacheLoaded()) {
		loadTrackMetaCache().catch((err) => {
			logger.warn({ error: (err as Error).message }, "元数据缓存加载失败");
		});
		pushToBuffer(input, time);
		return;
	}

	if (!(await passesTrackValidation(input))) return;

	pushToBuffer(input, time);
}

/** 会话频控：超限时记日志并返回 true（调用方据此丢弃事件） */
async function dropBySessionRateLimit(
	input: TrackEventInput,
): Promise<boolean> {
	if (!(await isTrackSessionRateLimited(input.sessionId))) return false;
	logger.warn(
		{ sessionId: input.sessionId, ip: input.ip },
		"埋点事件被丢弃：会话上报频率超限",
	);
	return true;
}

/** 时间钳制：异常客户端时间以服务端时间为准 */
function resolveEventTime(input: TrackEventInput): number {
	const time = clampTrackEventTime(input.time);
	if (time !== input.time) {
		logger.warn(
			{ originalTime: input.time, sessionId: input.sessionId, ip: input.ip },
			"埋点事件时间超出合理区间，已改用服务端时间",
		);
	}
	return time;
}

/** 校验事件名与属性；任一不通过即记日志并返回 false（该事件整条丢弃） */
async function passesTrackValidation(input: TrackEventInput): Promise<boolean> {
	if (!(await isTrackEventNameRegistered(input.name))) {
		logger.warn(
			{ name: input.name, sessionId: input.sessionId, ip: input.ip },
			"埋点事件被丢弃：事件名未注册",
		);
		return false;
	}
	return passesPropertyValidation(input);
}

/** 逐键校验属性：$ 开头只校验键是否注册，其余还需值类型匹配 */
async function passesPropertyValidation(
	input: TrackEventInput,
): Promise<boolean> {
	for (const key of Object.keys(input.properties)) {
		const value = input.properties[key];

		// $ 开头的系统属性只校验键是否存在，不做类型校验（服务端补齐）
		if (key.startsWith("$")) {
			if (!(await isTrackPropertyKeyRegistered(key))) {
				logger.warn(
					{ name: input.name, key, sessionId: input.sessionId, ip: input.ip },
					"埋点事件被丢弃：系统属性键未注册",
				);
				return false;
			}
			continue;
		}

		const expectedType = await getTrackPropertyDataType(key);
		if (!expectedType) {
			logger.warn(
				{ name: input.name, key, sessionId: input.sessionId, ip: input.ip },
				"埋点事件被丢弃：属性键未注册",
			);
			return false;
		}

		if (!isValidPropertyValue(value, expectedType)) {
			logger.warn(
				{
					name: input.name,
					key,
					expectedType,
					actualType: typeof value,
					sessionId: input.sessionId,
					ip: input.ip,
				},
				"埋点事件被丢弃：属性值类型校验失败",
			);
			return false;
		}
	}
	return true;
}

function pushToBuffer(input: TrackEventInput, time: number): void {
	eventWriter.push({
		time: new Date(time),
		userId: input.userId ?? null,
		sessionId: input.sessionId,
		name: input.name,
		properties: input.properties,
	});
}

/** 强制刷新缓冲（服务关闭前兜底；失败仅记日志，不阻断优雅关闭） */
export async function flushTrackEvents(): Promise<void> {
	try {
		await eventWriter.shutdown();
	} catch (err) {
		logger.error({ err }, "埋点事件缓冲刷入失败（优雅关闭继续）");
	}
}

export type {
	AnalyticsDelta,
	DimensionDistributionItem,
	EventRankingItem,
	JsonProperties,
	JsonValue,
	TimeSeriesPoint,
	TopPageItem,
	TrackAnalyticsQuery,
	TrackAnalyticsResult,
	TrackEventInput,
	TrackEventMetaInput,
	TrackEventMetaRecord,
	TrackEventQuery,
	TrackEventQueryResult,
	TrackEventRecord,
	TrackPropertyMetaInput,
	TrackPropertyMetaRecord,
} from "#/types/track";
export { ANALYTICS_DIMENSION_KEYS } from "#/types/track";
export { getTrackAnalytics } from "./track.analytics";
export { getTrackEventNames, searchTrackEvents } from "./track.events";
export {
	createTrackEventMeta,
	createTrackPropertyMeta,
	deleteTrackEventMeta,
	deleteTrackPropertyMeta,
	ensurePresetEvents,
	ensurePresetProperties,
	getTrackEventMeta,
	getTrackEventMetaList,
	getTrackPropertyMeta,
	getTrackPropertyMetaList,
	loadTrackMetaCache,
	resetTrackMetaCacheForTest,
	updateTrackEventMeta,
	updateTrackPropertyMeta,
} from "./track.meta";
export {
	clearTrackRateLimit,
	TRACK_RATE_LIMIT,
} from "./track.validate";
