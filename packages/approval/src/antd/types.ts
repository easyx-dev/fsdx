/**
 * 运行期视图的公共类型与文案
 *
 * 只依赖 @fsdx/approval/schema 与 antd：不引入 xyflow，保证 SSR 安全。
 */

import type { ReactNode } from "react";
import type {
	ApprovalInstanceResult,
	FlowFieldDescriptor,
	FlowNodeRun,
	FlowProgress,
} from "../schema";

/** 字段变更的展示形态（与宿主返回的 changes 结构一致） */
export interface ChangeView {
	readonly fieldKey: string;
	readonly label: string;
	readonly kind: "added" | "removed" | "changed";
	readonly before: unknown;
	readonly after: unknown;
}

/** 审批记录展示形态 */
export interface RecordView {
	readonly id: string;
	readonly nodeId: string | null;
	readonly nodeName: string | null;
	readonly round: number;
	readonly action: string;
	readonly actorName: string | null;
	readonly actorKind: string;
	readonly targetUserName: string | null;
	readonly comment: string | null;
	readonly attachmentIds: readonly string[];
	readonly changes: readonly ChangeView[];
	readonly createdAt: string | Date;
}

/** 任务展示形态 */
export interface TaskView {
	readonly id: string;
	readonly nodeId: string;
	readonly nodeName: string;
	readonly round: number;
	readonly kind: "approve" | "cc";
	readonly status: string;
	readonly assigneeName: string | null;
	readonly assigneeExternalId?: string | null;
	readonly dueAt: string | null;
	readonly completedAt: string | null;
}

/** 节点运行态 */
export type NodeRunView = FlowNodeRun;

/** 进度 */
export type ProgressView = FlowProgress;

/** 字段清单 */
export type FieldView = FlowFieldDescriptor;

/** 详情区块 props */
export interface ApprovalDetailSectionsProps {
	fields: readonly FieldView[];
	values: Readonly<Record<string, unknown>>;
	/** refId → 展示文案（引用字段用） */
	refLabels?: Readonly<Record<string, string>>;
	/** 自定义值格式化（优先于默认实现） */
	renderValue?: (field: FieldView, value: unknown) => ReactNode;
	/** 是否显示空值行 */
	showEmpty?: boolean;
}

/** 结果文案 */
export const RESULT_LABELS: Record<ApprovalInstanceResult, string> = {
	approved: "已通过",
	rejected: "已驳回",
	returned: "已退回",
	withdrawn: "已撤回",
	canceled: "已终止",
};
