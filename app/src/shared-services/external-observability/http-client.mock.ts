/**
 * 可编排的假传输实现：Demo 调试台与单测共用
 *
 * 不发出任何真实请求，只按声明返回响应或抛错——观测链路（快照 / 归因 / 状态机 /
 * 退避 / 重试）因此可以在零网络、零端口依赖下被完整验证。
 */
import type {
	HttpTransport,
	ObservedHttpRequest,
} from "#/shared-services/external-observability/http-client.server";

/** 假响应编排行 */
export interface MockBehavior {
	/** 响应状态码，默认 200 */
	status?: number;
	/** 响应体：对象按 JSON 序列化，字符串原样 */
	body?: unknown;
	/** 响应头 */
	headers?: Record<string, string>;
	/** 延迟毫秒（用于演示耗时与超时） */
	delayMs?: number;
	/** 抛网络层错误（如 ECONNRESET / ENOTFOUND） */
	networkError?: string;
	/** 抛超时错误（与 AbortSignal.timeout 同形） */
	timeout?: boolean;
	/** 生成指定字节量的大响应体（验证截断） */
	largeBodySize?: number;
}

/** 延迟等待 */
function sleep(ms: number): Promise<void> {
	if (ms <= 0) return Promise.resolve();
	return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 构造超时错误：code 与 name 与真实环境一致，保证归类口径相同 */
function timeoutError(): Error {
	const err = new Error("The operation was aborted due to timeout");
	err.name = "TimeoutError";
	(err as Error & { code?: string }).code = "ETIMEDOUT";
	return err;
}

/** 构造网络错误 */
function networkError(code: string): Error {
	const err = new Error(`connect ${code} ${"mock.example.com"}`);
	(err as Error & { code?: string }).code = code;
	return err;
}

/** 把声明转成响应体文本 */
function renderBody(behavior: MockBehavior): string {
	if (behavior.largeBodySize && behavior.largeBodySize > 0) {
		return "x".repeat(behavior.largeBodySize);
	}
	if (behavior.body === undefined) return JSON.stringify({ ok: true });
	if (typeof behavior.body === "string") return behavior.body;
	return JSON.stringify(behavior.body);
}

/**
 * 创建假传输
 * 行为可以是单个声明，也可以按调用次序依次取用（验证重试：第 1 次失败、第 2 次成功）
 */
export function createMockTransport(
	behavior: MockBehavior | MockBehavior[],
): HttpTransport {
	const queue = Array.isArray(behavior) ? [...behavior] : undefined;
	const fallback = Array.isArray(behavior) ? behavior.at(-1) : behavior;
	let callCount = 0;

	return async (_request: ObservedHttpRequest) => {
		callCount += 1;
		const current =
			queue && queue.length > 0 ? (queue.shift() as MockBehavior) : fallback;
		const resolved = current ?? { status: 200 };
		await sleep(resolved.delayMs ?? 0);
		if (resolved.timeout) throw timeoutError();
		if (resolved.networkError) throw networkError(resolved.networkError);
		const body = renderBody(resolved);
		return new Response(body, {
			status: resolved.status ?? 200,
			headers: {
				"content-type": "application/json",
				"x-mock-call-count": String(callCount),
				...(resolved.headers ?? {}),
			},
		});
	};
}

/** 假流式响应编排 */
export interface MockStreamBehavior<T> {
	/** 数据块 */
	chunks: T[];
	/** 产出第 N 块后抛错（1 起） */
	failAt?: number;
	/** 每块间隔毫秒 */
	intervalMs?: number;
}

/** 创建假流：用于演示「流内失败」与「消费方放弃」两种收口 */
export async function* createMockStream<T>(
	behavior: MockStreamBehavior<T>,
): AsyncGenerator<T> {
	let index = 0;
	for (const chunk of behavior.chunks) {
		index += 1;
		if (behavior.intervalMs) await sleep(behavior.intervalMs);
		if (behavior.failAt && index === behavior.failAt) {
			throw new Error("上游流式中断（mock）");
		}
		yield chunk;
	}
}
