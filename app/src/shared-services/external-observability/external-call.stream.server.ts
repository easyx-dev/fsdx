/**
 * 流式外部调用的观测收口：按流生命周期记成功 / 失败 / 放弃
 *
 * 与执行与记录（external-call.recorder）分离——本模块只处理 AsyncIterable 的生命周期收口。
 */
import { logger } from "#/shared-services/logger";
import { getExternalTargetPolicy } from "./external-call.cache";
import { isAbortError } from "./external-call.classify";
import { getExternalCallContext, newSpanId } from "./external-call.context";
import {
	type RecordExternalCallInput,
	recordFailure,
} from "./external-call.recorder";
import {
	type CallCompletionInput,
	type ExternalCallOptions,
	writeCallCompletion,
} from "./external-call.rows";

/**
 * 观测流式外部调用
 *
 * 单次记录只能覆盖「请求已发出」这一时点，对流式响应既测不到真实耗时、也漏掉流内失败，
 * 故按流生命周期收口：自然结束记成功（整段耗时）、流内抛错记失败并原样抛出、
 * 消费方中途放弃（客户端断开）不记结果，避免把取消计入失败率。
 */
export async function* observeExternalStream<T>(
	stream: AsyncIterable<T>,
	options: ExternalCallOptions,
): AsyncGenerator<T> {
	const policy = await getExternalTargetPolicy(options.system);
	const outer = getExternalCallContext();
	const step = outer?.nextStep?.();
	const callId = crypto.randomUUID();
	const startedAt = new Date();
	let settled = false;
	const base: Omit<CallCompletionInput, "status" | "durationMs"> = {
		callId,
		traceId: outer?.traceId,
		stepIndex: step?.stepIndex,
		spanId: newSpanId(),
		parentSpanId: step?.parentSpanId ?? outer?.parentSpanId,
		options,
		policy,
		startedAt,
		attemptCount: 1,
	};
	try {
		for await (const chunk of stream) {
			yield chunk;
		}
		settled = true;
		writeCallCompletion({
			...base,
			status: "success",
			durationMs: Date.now() - startedAt.getTime(),
		});
		outer?.reportCall?.("success");
	} catch (err) {
		settled = true;
		recordFailure(base, err);
		outer?.reportCall?.(isAbortError(err) ? "canceled" : "failed");
		throw err;
	} finally {
		// 未 settle 即退出 = 消费方提前 break，不计结果（取消不算失败）
		if (!settled) {
			logger.debug(
				{ callId, system: options.system, operation: options.operation },
				"外部流式调用被消费方放弃，不记录结果",
			);
		}
	}
}

/** 供适配器复用：把已有结果转成事后记录（push 等「适配器只返回结果」的模块用） */
export function toRecordInput(
	options: ExternalCallOptions,
	result: {
		ok: boolean;
		durationMs: number;
		httpStatus?: number;
		error?: string;
		errorKind?: string;
		responseBody?: unknown;
	},
): RecordExternalCallInput {
	return {
		...options,
		success: result.ok,
		duration: result.durationMs,
		status: result.httpStatus,
		error: result.ok ? undefined : (result.error ?? "调用失败"),
		responseBody: result.responseBody,
	};
}
