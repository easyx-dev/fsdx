/**
 * 外部调用采集入口：汇总「链路生命周期」与「单次调用执行与记录」两组记录器
 *
 * 对外路径与导出面保持不变，调用方无需感知内部拆分；未链化的调用描述、
 * 执行体附加结果等跨两组共用的类型也从这里透出。
 */

export type { ExternalCallStatus } from "#/types/external-call";
export type {
	CallContext,
	CallInterpretation,
	ExecutorResult,
	RecordExternalCallInput,
} from "./external-call.call-recorder";
export {
	executeAndRecord,
	recordExternalCall,
	recordExternalCallAsync,
	recordFailure,
} from "./external-call.call-recorder";
export type { ExternalCallOptions } from "./external-call.rows";
export {
	emitAttemptMetrics,
	emitCallMetrics,
	writeCallCompletion,
} from "./external-call.rows";
export type {
	ExternalTraceScope,
	StartTraceInput,
} from "./external-call.trace-recorder";
export {
	runExternalCall,
	startTrace,
} from "./external-call.trace-recorder";
