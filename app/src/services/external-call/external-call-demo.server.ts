/**
 * Demo 调试台的服务端实现：用可编排的假传输把观测链路走完整
 *
 * 全部场景都不发真实请求（transport 注入），因此生产环境也安全；
 * 目的不是演示业务，而是让「链路 → 步骤 → 尝试 → 重试 → 脱敏」这些能力
 * 在一个页面里逐项可点、可验证。
 */

import { eq } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db/index";
import { externalCall, externalCallAttempt } from "#/db/schema";
import {
	externalFetch,
	flushExternalCalls,
	observeExternalStream,
	registerReplayHandler,
	startTrace,
} from "#/shared-services/external-observability";
import {
	createMockStream,
	createMockTransport,
	type MockBehavior,
} from "#/shared-services/external-observability/http-client.mock";
import type { ExternalCapture, ExternalJson } from "#/types/external-call";
import type { demoCallSchema, demoChainSchema } from "./external-call.schemas";

/** Demo 使用的外部系统 code（预置档案 demo.mock，采全量快照便于观察脱敏） */
const DEMO_SYSTEM = "demo.mock";

/** 单次调用场景 */
export type DemoCallInput = z.infer<typeof demoCallSchema>;

/** 多步链路场景 */
export type DemoChainInput = z.infer<typeof demoChainSchema>;

/** 场景 → 假响应行为 */
function behaviorOf(outcome: DemoCallInput["outcome"]): MockBehavior {
	switch (outcome) {
		case "http_4xx":
			return { status: 400, body: { error: "invalid_argument" } };
		case "http_5xx":
			return { status: 503, body: { error: "upstream_unavailable" } };
		case "rate_limit":
			return {
				status: 429,
				body: { error: "too_many_requests" },
				headers: { "retry-after": "30" },
			};
		case "timeout":
			return { timeout: true };
		case "network":
			return { networkError: "ECONNRESET" };
		case "slow":
			return { status: 200, delayMs: 1200, body: { ok: true, slow: true } };
		case "large":
			return { status: 200, largeBodySize: 5000 };
		default:
			return { status: 200, body: { ok: true } };
	}
}

/** 演示用的脱敏凭据：用于验证快照里的打码效果 */
const DEMO_SECRET_HEADERS = {
	authorization: "Bearer demo-token-should-be-masked",
	"x-api-key": "sk-demo-should-be-masked",
	"x-trace-note": "not-sensitive",
};

/** Demo 结果：带回 id 便于前端跳转列表/详情 */
export interface DemoCallResult {
	traceId?: string;
	callId: string;
	ok: boolean;
	status: number;
	durationMs: number;
	/** 失败归因（成功时为 undefined） */
	errorKind?: string;
	error?: string;
}

/** 场景 ①：单次调用（成功 / 各类失败 / 慢响应 / 大响应体） */
export async function runDemoCall(
	input: DemoCallInput,
): Promise<DemoCallResult> {
	const trace = await startTrace({
		source: "demo",
		name: "demo.single",
		context: { outcome: input.outcome, capture: input.capture },
	});
	try {
		return await trace.run(async () => {
			try {
				const response = await externalFetch<unknown>(
					{
						system: DEMO_SYSTEM,
						operation: "demo.single",
						kind: "http",
						method: "POST",
						url: "https://demo.mock/v1/single",
						headers: DEMO_SECRET_HEADERS,
						requestBody: { scenario: input.outcome, token: "demo-secret" },
						// handler 模式：重放由 demo.mock 的重放器负责（假传输只在本次进程内有效）
						replay: { mode: "handler", key: input.outcome, payload: input },
						capture: input.capture as ExternalCapture | undefined,
					},
					{ transport: createMockTransport(behaviorOf(input.outcome)) },
				);
				return {
					traceId: trace.traceId,
					callId: response.callId,
					ok: response.ok,
					status: response.status,
					durationMs: response.durationMs,
				};
			} catch (err) {
				// 网络/超时类错误会抛出：call 记录已由观测层写入，这里补出结果给页面展示
				return {
					traceId: trace.traceId,
					callId: await latestCallId(trace.traceId),
					ok: false,
					status: 0,
					durationMs: 0,
					errorKind: err instanceof Error ? err.name : "unknown",
					error: err instanceof Error ? err.message : String(err),
				};
			}
		});
	} finally {
		await trace.finish();
	}
}

/** 场景 ②：多步链路（可指定第 N 步失败、失败后中断或继续） */
export interface DemoChainResult {
	traceId?: string;
	steps: { key: string; status: string }[];
	/** 失败详情（若有） */
	failedAt?: string;
}

/** 链路步骤定义：三步串行，后一步依赖前一步的产物 */
const CHAIN_STEPS = [
	{ key: "fetch_token", operation: "demo.fetch_token" },
	{ key: "query_data", operation: "demo.query_data" },
	{ key: "push_result", operation: "demo.push_result" },
] as const;

/** 单个链路步骤定义 */
type ChainStep = (typeof CHAIN_STEPS)[number];

/**
 * 执行单步链路调用
 *
 * 网络 / 超时类失败会抛错，与 5xx 一样只返回 failed——是否中断由循环顶部的
 * failMode 分支决定，页面因此始终能拿到步骤摘要。
 */
async function runChainStep(
	step: ChainStep,
	shouldFail: boolean,
): Promise<"success" | "failed"> {
	try {
		const response = await externalFetch<unknown>(
			{
				system: DEMO_SYSTEM,
				operation: step.operation,
				kind: "http",
				method: "POST",
				url: `https://demo.mock/v1/${step.key}`,
				headers: DEMO_SECRET_HEADERS,
				requestBody: { step: step.key },
				replay: {
					mode: "handler",
					key: step.key,
					payload: { step: step.key },
				},
			},
			{
				transport: createMockTransport(
					shouldFail
						? { status: 500, body: { error: "boom" } }
						: { status: 200 },
				),
			},
		);
		return response.ok ? "success" : "failed";
	} catch {
		return "failed";
	}
}

/** 中断后续步骤：显式留痕，避免链路看起来「少了一步」 */
async function skipChainStep(
	trace: Awaited<ReturnType<typeof startTrace>>,
	step: ChainStep,
	failedAt: string,
): Promise<void> {
	await trace.skip(
		{ system: DEMO_SYSTEM, operation: step.operation, kind: "http" },
		`前序步骤 ${failedAt} 失败，按 failMode=abort 跳过`,
	);
}

/** 场景 ②：跑一条三步链路 */
export async function runDemoChain(
	input: DemoChainInput,
): Promise<DemoChainResult> {
	const trace = await startTrace({
		source: "demo",
		name: "demo.chain",
		context: { failAt: input.failAt, failMode: input.failMode },
	});
	const steps: { key: string; status: string }[] = [];
	let failedAt: string | undefined;

	try {
		await trace.run(async () => {
			for (const [index, step] of CHAIN_STEPS.entries()) {
				const stepNo = index + 1;
				if (failedAt && input.failMode === "abort") {
					await skipChainStep(trace, step, failedAt);
					steps.push({ key: step.key, status: "skipped" });
					continue;
				}
				const status = await runChainStep(step, input.failAt === stepNo);
				steps.push({ key: step.key, status });
				if (status === "failed") failedAt = step.key;
			}
		});
	} finally {
		await trace.finish();
	}
	return { traceId: trace.traceId, steps, failedAt };
}

/** 场景 ④：流式观测（正常结束 / 流内失败 / 消费方放弃） */
export interface DemoStreamResult {
	traceId?: string;
	consumed: number;
	mode: string;
	error?: string;
}

/** 场景 ④：跑一次流式观测 */
export async function runDemoStream(
	mode: "success" | "fail" | "abandon",
): Promise<DemoStreamResult> {
	const trace = await startTrace({
		source: "demo",
		name: "demo.stream",
		context: { mode },
	});
	let consumed = 0;
	let error: string | undefined;
	try {
		await trace.run(async () => {
			const stream = createMockStream({
				chunks: ["chunk-1", "chunk-2", "chunk-3", "chunk-4"],
				failAt: mode === "fail" ? 3 : undefined,
				intervalMs: 60,
			});
			try {
				for await (const _chunk of observeExternalStream(stream, {
					system: DEMO_SYSTEM,
					operation: "demo.stream",
					kind: "stream",
					method: "GET",
					url: "https://demo.mock/v1/stream",
					replay: { mode: "none" },
				})) {
					consumed += 1;
					// 消费方主动放弃：用于验证「取消不计失败」
					if (mode === "abandon" && consumed >= 2) break;
				}
			} catch (err) {
				error = err instanceof Error ? err.message : String(err);
			}
		});
	} finally {
		await trace.finish();
	}
	return { traceId: trace.traceId, consumed, mode, error };
}

/** 取某条链最新的一条调用 id（网络类错误不返回 callId，需回查） */
async function latestCallId(traceId?: string): Promise<string> {
	await flushExternalCalls();
	if (!traceId) return "";
	const [row] = await db
		.select({ id: externalCall.id })
		.from(externalCall)
		.where(eq(externalCall.traceId, traceId))
		.limit(1);
	return row?.id ?? "";
}

/** 场景 ⑤：读回落库后的快照与尝试记录（含脱敏效果与采集级别） */
export interface DemoSnapshotResult {
	call?: {
		id: string;
		status: string;
		system: string;
		operation: string;
		capture?: string;
		requestSnapshot?: ExternalJson;
		responseBody: string | null;
		httpStatus: number | null;
		durationMs: number | null;
		errorKind: string | null;
	};
	attempts: {
		attemptNo: number;
		trigger: string;
		status: string;
		httpStatus: number | null;
		durationMs: number | null;
		errorKind: string | null;
		operatorName: string | null;
	}[];
}

/** 场景 ⑤：回读最近一条 demo 调用的落库内容 */
export async function getDemoSnapshot(
	callId?: string,
): Promise<DemoSnapshotResult> {
	await flushExternalCalls();
	const [row] = callId
		? await db
				.select()
				.from(externalCall)
				.where(eq(externalCall.id, callId))
				.limit(1)
		: await db
				.select()
				.from(externalCall)
				.where(eq(externalCall.system, DEMO_SYSTEM))
				.orderBy(externalCall.createdAt)
				.limit(1);
	if (!row) return { attempts: [] };
	const attempts = await db
		.select()
		.from(externalCallAttempt)
		.where(eq(externalCallAttempt.callId, row.id))
		.orderBy(externalCallAttempt.attemptNo);
	return {
		call: {
			id: row.id,
			status: row.status,
			system: row.system,
			operation: row.operation,
			capture: row.requestSnapshot?.capture,
			requestSnapshot: row.requestSnapshot as ExternalJson,
			responseBody: row.responseBody,
			httpStatus: row.httpStatus,
			durationMs: row.durationMs,
			errorKind: row.errorKind,
		},
		attempts: attempts.map((attempt) => ({
			attemptNo: attempt.attemptNo,
			trigger: attempt.trigger,
			status: attempt.status,
			httpStatus: attempt.httpStatus,
			durationMs: attempt.durationMs,
			errorKind: attempt.errorKind,
			operatorName: attempt.operatorName,
		})),
	};
}

/**
 * 注册 demo 的重放器：重试时不发真实请求，只做一次「假成功」
 *
 * 真实业务的重放器会重新执行一次业务动作（如 push 的投递重发）；
 * demo 里保持无副作用，重试按钮因此可以在生产环境安全演示。
 */
export function registerDemoReplayHandler(): void {
	registerReplayHandler(DEMO_SYSTEM, async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});
}
