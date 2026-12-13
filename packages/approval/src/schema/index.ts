/**
 * @fsdx/approval/schema —— 审批流程的纯逻辑层
 *
 * 本入口不得依赖 React / antd / 图编辑库：服务端保存校验、AI 契约派生、
 * 运行期选路与视图层展示都从这里取值，一旦引入视图依赖就会把浏览器端运行时拖进服务端。
 * 边界由 src/__tests__/boundary.test.ts 机械守门。
 */

export { describeApprovalFlowContract } from "./contract";
export {
	changedFieldKeys,
	diffFlowValues,
	type FlowChangeKind,
	type FlowFieldChange,
	formatFlowValue,
	isBlankValue,
	sameValue,
	stableValueKey,
	summarizeFlowChanges,
} from "./diff";
export {
	decideJoin,
	decideNodeOutcome,
	describeApproverRule,
	describeFlowNode,
	describeNodeApprovers,
	evaluateFlowCondition,
	type FlowRuntimeContext,
	flowNodeById,
	isDeadEnd,
	type JoinDecision,
	type JoinTokenState,
	type NodeDecision,
	outgoingEdges,
	selectNextEdge,
	selectNextEdges,
	shouldEnterAutoNode,
	splitGroupIdOf,
} from "./engine";
export * from "./flow.constants";
export {
	approvalFlowConfigSchema,
	approverRuleListSchema,
	approverRuleSchema,
	createEmptyFlow,
	flowEdgeSchema,
	flowExprSchema,
	flowNodeSchema,
	flowPointSchema,
	parseApprovalFlow,
} from "./flow.schema";
export type {
	ApprovalFlowConfig,
	ApproveNode,
	ApproverRule,
	AutoNode,
	CcNode,
	ConditionalRule,
	DelayNode,
	FlowEdge,
	FlowEscalationLevel,
	FlowFieldDescriptor,
	FlowIssue,
	FlowNode,
	FlowNodeActivation,
	FlowNodeRun,
	FlowNodeSummary,
	FlowPoint,
	FlowProgress,
	FlowTaskView,
	FlowValidationOptions,
	GatewayNode,
	StartNode,
} from "./flow.types";
export {
	autoLayoutFlow,
	flowLevels,
	LAYOUT_COLUMN_GAP,
	LAYOUT_ROW_GAP,
} from "./layout";
export {
	collectFlowFieldRefs,
	formatFlowIssuesForAi,
	hasBlockingFlowIssue,
	listUpstreamNodes,
	summarizeFlowNodes,
	validateFlow,
} from "./lint";
