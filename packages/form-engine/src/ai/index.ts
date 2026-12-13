/**
 * @fsdx/form-engine/ai —— AI 创作表单的纯逻辑层
 *
 * 只负责「契约注入、输出提取、补丁应用」，不发起任何网络调用也不读环境：
 * 真正的模型调用留在宿主（app 的 shared-services/ai），这样可以：
 * 1. 与服务端 AI 编排解耦，包内可完整单测；
 * 2. 换模型/换厂商不影响 prompt、补丁协议与提取逻辑；
 * 3. 包内零 env、零日志依赖，符合包边界。
 */

export type {
	FormAiChatMessage,
	FormAiChatMessageStatus,
	FormAiChatRole,
} from "./chat.types";
export {
	type ExtractFormPatchResult,
	extractFormPatch,
	stripFormPatch,
} from "./chat-prompt";
export { type ExtractResult, extractJsonObject } from "./extract";
export {
	type ApplyFormOperationsResult,
	applyFormOperations,
	describeFormOperations,
	type FormOperation,
	formOperationSchema,
	formOperationsSchema,
	summarizeFormOperations,
} from "./ops";
export {
	type AuthoringContext,
	type AuthoringReferenceSource,
	type AuthoringSelection,
	buildChatRepairUserMessage,
	buildChatSystemPrompt,
	type ChatPromptInput,
} from "./prompts";
