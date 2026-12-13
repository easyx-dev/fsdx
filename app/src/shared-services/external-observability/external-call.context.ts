/**
 * 外部调用链上下文（AsyncLocalStorage）与 W3C 形态 ID 生成
 *
 * 作用域只为「隐式携带链路身份」：调用方不必逐层传 traceId，采集入口也能据此
 * 挂父子关系、向外注入 traceparent。与 request-context 各自独立——后者承载 HTTP 请求
 * 与操作者身份，本上下文只承载外部调用链路，两者互不覆盖。
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { ExternalCallStatus } from "#/types/external-call";

/** 外部调用上下文 */
export interface ExternalCallContext {
	/** 调用链 id（external_trace.id） */
	traceId?: string;
	/** W3C trace-id（32 位十六进制），可与外部追踪体系对接 */
	traceKey?: string;
	/** 当前步骤的父 span-id（子调用继承，用于瀑布图缩进） */
	parentSpanId?: string;
	/** 来源模块 code，便于日志按模块切片 */
	source?: string;
	/** 领取下一个步骤序号（由 trace 作用域注入，保证调用方无需手工编号） */
	nextStep?: () => { stepIndex: number; parentSpanId?: string };
	/** 向链汇报一次调用的最终状态（由 trace 作用域注入，用于汇总计数） */
	reportCall?: (status: ExternalCallStatus) => void;
	/**
	 * 惰性建链：首次出站调用前建立链路行并并入当前上下文
	 * 入站开放 API 用——没有出站调用的请求不落链行，只透传 traceparent
	 */
	ensureTrace?: () => Promise<void>;
}

const storage = new AsyncLocalStorage<ExternalCallContext>();

/** 读取当前上下文（无上下文返回 undefined） */
export function getExternalCallContext(): ExternalCallContext | undefined {
	return storage.getStore();
}

/**
 * 在外部调用上下文中执行
 * 与已有上下文**浅合并**：嵌套作用域只补充自己声明的字段，不抹掉外层链路身份
 */
export function runWithExternalCallContext<T>(
	context: Partial<ExternalCallContext>,
	fn: () => T,
): T {
	const merged = { ...storage.getStore(), ...context };
	return storage.run(merged, fn);
}

/** 生成 W3C trace-id（32 位十六进制） */
export function newTraceKey(): string {
	return crypto.randomUUID().replaceAll("-", "");
}

/**
 * 就地更新当前上下文
 * 只作用于正在执行的上下文对象（无上下文时忽略），用于惰性建链后补入 traceId 等字段
 */
export function updateExternalCallContext(
	patch: Partial<ExternalCallContext>,
): void {
	const store = storage.getStore();
	if (store) Object.assign(store, patch);
}

/** 生成 W3C span-id（16 位十六进制） */
export function newSpanId(): string {
	return crypto.randomUUID().replaceAll("-", "").slice(0, 16);
}

/** 组出 W3C traceparent 头（采样标记固定为 01，本服务只做记录不做采样） */
export function formatTraceparent(
	traceKey: string | undefined,
	spanId: string | undefined,
): string | undefined {
	if (!traceKey || !spanId) return undefined;
	return `00-${traceKey}-${spanId}-01`;
}
