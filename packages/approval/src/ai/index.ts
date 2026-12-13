/**
 * @fsdx/approval/ai —— AI 生成审批流程的纯逻辑层
 *
 * 补丁协议、提取与提示词全部无框架依赖：服务端用于校验回灌，客户端用于候选卡片。
 */

export {
	extractFlowPatch,
	type FlowPatchExtraction,
	stripFlowPatch,
} from "./extract";
export {
	applyFlowOperations,
	describeFlowOperations,
	type FlowApplyResult,
	type FlowOperation,
	flowOperationSchema,
	flowOperationsSchema,
} from "./ops";
export {
	buildApprovalChatSystemPrompt,
	buildApprovalRepairMessage,
} from "./prompt";
