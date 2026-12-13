/**
 * @fsdx/approval/designer —— 可视化编排器与只读流程图
 *
 * 本入口依赖 @xyflow/react 与画布样式，宿主必须 `ClientOnly + 动态 import` 挂载；
 * 服务端与 SSR 首屏都不得静态引入本子路径。
 */

export { ApprovalDesigner } from "./ApprovalDesigner";
export { ApprovalFlowGraph } from "./ApprovalFlowGraph";
export { ApproverEditor } from "./ApproverEditor";
export {
	type ApprovalAiChatController,
	useApprovalAiChat,
} from "./chat/use-approval-ai-chat";
export { DesignerAiPanel } from "./DesignerAiPanel";
export {
	type ApprovalDesignerState,
	useApprovalDesigner,
} from "./designer-state";
export { EdgeInspector } from "./EdgeInspector";
export {
	FlowSurface,
	type FlowSurfaceProps,
	toCanvasGraph,
} from "./FlowSurface";
export { NodeInspector } from "./NodeInspector";
export type {
	ApprovalAiChatConfig,
	ApprovalDeptNode,
	ApprovalDesignerProps,
	ApprovalDirectory,
	ApprovalFlowGraphProps,
	ApprovalPatchStatus,
	ApprovalRoleOption,
	ApprovalUserOption,
} from "./types";
