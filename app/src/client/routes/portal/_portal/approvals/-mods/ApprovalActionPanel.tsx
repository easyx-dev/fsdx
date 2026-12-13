/**
 * 审批处理面板：操作条 + 撤回转交 + 本节点可修改字段
 *
 * 只做布局与传参；决策提交、附件上传与目标人选择都由路由页持有，
 * 因为这些动作共享同一份任务上下文与提示口径。
 */

import { ApprovalActionBar, type FieldView } from "@fsdx/approval/antd";
import { Button, Typography } from "antd";
import { ApprovalAttachmentList } from "./ApprovalAttachmentList";
import { WritableFieldsEditor } from "./WritableFieldsEditor";

export interface ApprovalActionPanelProps {
	/** 当前节点名称（处理条标题） */
	nodeName?: string;
	/** 当前节点是否要求填写意见 */
	commentRequired: boolean;
	/** 本次待提交的字段改动数 */
	pendingChangeCount: number;
	submitting: boolean;
	/** 当前用户名下是否有可处理任务 */
	canDecide: boolean;
	returnTargets: Array<{ id: string; name: string }>;
	commentTemplates: Array<{ id: string; text: string }>;
	attachmentIds: readonly string[];
	maxAttachments: number;
	/** 本节点可写字段（为空时不显示编辑器） */
	writableFields: readonly FieldView[];
	values: Record<string, unknown>;
	/** 当前用户可撤回的转交 */
	revocableTransfer?: { taskId: string; targetUserName: string | null } | null;
	onPickAttachment: (file: File) => void;
	onRemoveAttachment: (fileId: string) => void;
	onPatchChange: (patch: Record<string, unknown>) => void;
	/** 决策回调：action 与包内 DecideAction 对齐（含 return，由宿主按需处理） */
	onDecide: (action: "approve" | "reject" | "return", comment: string) => void;
	onReturnTo: (targetNodeId: string, comment: string) => void;
	onTransfer: () => void;
	onAddSign: () => void;
	onRevokeTransfer: () => void;
}

export function ApprovalActionPanel({
	nodeName,
	commentRequired,
	pendingChangeCount,
	submitting,
	canDecide,
	returnTargets,
	commentTemplates,
	attachmentIds,
	maxAttachments,
	writableFields,
	values,
	revocableTransfer,
	onPickAttachment,
	onRemoveAttachment,
	onPatchChange,
	onDecide,
	onReturnTo,
	onTransfer,
	onAddSign,
	onRevokeTransfer,
}: ApprovalActionPanelProps) {
	return (
		<div className="rounded border p-4">
			<Typography.Text strong>处理</Typography.Text>
			<div className="mt-3">
				<ApprovalActionBar
					nodeName={nodeName}
					commentRequired={commentRequired}
					pendingChangeCount={pendingChangeCount}
					submitting={submitting}
					canDecide={canDecide}
					returnTargets={returnTargets}
					commentTemplates={commentTemplates}
					attachments={
						<ApprovalAttachmentList
							attachmentIds={attachmentIds}
							maxCount={maxAttachments}
							onPick={onPickAttachment}
							onRemove={onRemoveAttachment}
						/>
					}
					onDecide={onDecide}
					onReturnTo={onReturnTo}
					onTransfer={onTransfer}
					onAddSign={onAddSign}
				/>
				{revocableTransfer ? (
					<div className="mt-3">
						<Button size="small" onClick={onRevokeTransfer}>
							撤回转交
							{revocableTransfer.targetUserName
								? `（${revocableTransfer.targetUserName}）`
								: ""}
						</Button>
					</div>
				) : null}
				{writableFields.length > 0 ? (
					<div className="mt-4">
						<Typography.Text type="secondary" className="text-[12px]">
							本节点可修改字段
						</Typography.Text>
						<WritableFieldsEditor
							fields={writableFields}
							values={values}
							onChange={onPatchChange}
						/>
					</div>
				) : null}
			</div>
		</div>
	);
}
