/**
 * @fsdx/approval/antd —— 审批运行期视图（SSR 安全）
 *
 * 只依赖 antd 与 /schema：详情、变更对比、时间线、状态标签、操作条与批量结果。
 * 流程图（xyflow）在 /designer，宿主需 ClientOnly + 动态 import 挂载。
 */

export { ApprovalActionBar, type DecideAction } from "./ApprovalActionBar";
export {
	ApprovalBatchResult,
	type ApprovalBatchResultItem,
	type ApprovalBatchResultProps,
} from "./ApprovalBatchResult";
export { ApprovalChangeDiff } from "./ApprovalChangeDiff";
export {
	ApprovalDetailSections,
	ApprovalFieldTags,
} from "./ApprovalDetailSections";
export { ApprovalStatusTag } from "./ApprovalStatusTag";
export { ApprovalRecordSummary, ApprovalTimeline } from "./ApprovalTimeline";
export {
	type ApprovalDetailSectionsProps,
	type ChangeView,
	type FieldView,
	type NodeRunView,
	type ProgressView,
	RESULT_LABELS,
	type RecordView,
	type TaskView,
} from "./types";
