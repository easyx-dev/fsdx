/**
 * 审批中心批量操作条：批量意见 + 批量同意 / 驳回
 *
 * 只负责这一条工具条的布局与按钮态；候选行、提交与结果提示由路由页持有，
 * 因为批量结果要刷新列表并复用同一份行数据。
 */

import { Button, Input, Typography } from "antd";

export interface ApprovalBatchBarProps {
	/** 已勾选且确有待处理任务的行数 */
	selectedCount: number;
	comment: string;
	onCommentChange: (comment: string) => void;
	submitting: boolean;
	/** 列表加载中或没有候选行时禁用 */
	disabled: boolean;
	onApprove: () => void;
	onReject: () => void;
}

export function ApprovalBatchBar({
	selectedCount,
	comment,
	onCommentChange,
	submitting,
	disabled,
	onApprove,
	onReject,
}: ApprovalBatchBarProps) {
	return (
		<div className="flex items-center gap-3">
			<Typography.Text type="secondary">
				已选 {selectedCount} 条
			</Typography.Text>
			<Input
				style={{ width: 280 }}
				placeholder="批量意见（驳回必填）"
				value={comment}
				onChange={(event) => onCommentChange(event.target.value)}
				maxLength={2000}
			/>
			<Button
				type="primary"
				size="small"
				loading={submitting}
				disabled={disabled}
				onClick={onApprove}
			>
				批量同意
			</Button>
			<Button
				danger
				size="small"
				loading={submitting}
				disabled={disabled}
				onClick={onReject}
			>
				批量驳回
			</Button>
		</div>
	);
}
