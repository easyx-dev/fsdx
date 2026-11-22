/**
 * 跨 bundle 共享的观测注册表：重放器 / 告警钩子 / 策略缓存
 *
 * Nitro 入口（bootstrap、定时任务）与 SSR 渲染器（Server Function）各自打包本模块，
 * 模块级单例会分裂——bootstrap 注册的重放器在 SFn 里查不到、策略缓存各存一份。
 * 与 `shared-services/metrics` 同一套解法：实例挂 globalThis，进程内只有一份。
 */
import { MemoryCache } from "@fsdx/lib/cache";
import type { ExternalTargetPolicy } from "#/types/external-call";

/** 业务重放器：入参由调用记录的 replay_* 字段还原 */
export type ExternalReplayHandler = (ctx: {
	callId: string;
	attemptNo: number;
	key?: string;
	payload?: unknown;
	idempotencyKey?: string;
	trigger: "auto" | "manual";
}) => Promise<void>;

/** 死信回调：由宿主接线到运维告警 */
export interface ExternalCallHooks {
	onCallDead?: (info: {
		callId: string;
		traceId: string | null;
		system: string;
		operation: string;
		errorKind: string | null;
		error: string | null;
		attemptCount: number;
		source?: string;
	}) => void;
}

/** 注册表形态 */
export interface ExternalObservabilityRegistry {
	/** system → 业务重放器 */
	replayHandlers: Map<string, ExternalReplayHandler>;
	/** 宿主注入的告警回调 */
	hooks: ExternalCallHooks;
	/** 外部系统策略缓存（system → 策略） */
	policyCache: MemoryCache<ExternalTargetPolicy>;
}

/** 全局注册表键：与 metrics 采用同一约定 */
const REGISTRY_KEY = "__APP_EXTERNAL_OBSERVABILITY__";

/** 已解析的注册表（进程内缓存，避免每次调用重建默认实例） */
let resolved: ExternalObservabilityRegistry | undefined;

/**
 * 惰性获取全局注册表（首次访问创建，之后跨 bundle 复用同一实例）
 *
 * 与 metrics 一样保留已存在的实例、只补缺字段：热更新后新代码多出来的字段
 * 不能是 undefined，否则注册/查询会直接抛到业务路径上。
 */
export function getObservabilityRegistry(): ExternalObservabilityRegistry {
	// 本函数在策略每次读写时都会被调用，解析结果要缓存：否则每次外部调用都会
	// 白分配一个 Map + 一个 MemoryCache，并重写一遍 globalThis
	if (resolved) return resolved;

	const global = globalThis as typeof globalThis & {
		[REGISTRY_KEY]?: ExternalObservabilityRegistry;
	};
	const defaults: ExternalObservabilityRegistry = {
		replayHandlers: new Map(),
		hooks: {},
		policyCache: new MemoryCache<ExternalTargetPolicy>({
			// 档案是低频配置，5 分钟足够；管理端保存时走显式失效
			defaultTTL: 5 * 60 * 1000,
		}),
	};
	global[REGISTRY_KEY] = Object.assign(defaults, global[REGISTRY_KEY]);
	resolved = global[REGISTRY_KEY]!;
	return resolved;
}
