/**
 * 审批操作条：同意 / 驳回 / 退回 / 转交 / 加签
 *
 * 不直接 popup（antd 静态方法需宿主 App 上下文）：错误与必填提示都内联展示。
 * 转交/加签的目标人由宿主弹窗选择，这里只负责触发回调。
 */

import { Alert, Button, Input, Select, Space, Typography } from "antd";
import { type ReactNode, useState } from "react";

export type DecideAction = "approve" | "reject" | "return";

export interface ApprovalActionBarProps {
	/** 当前节点名（提示用） */
	nodeName?: string;
	/** 节点要求同意必填意见 */
	commentRequired?: boolean;
	/** 审批人本次已修改的字段数（展示提示） */
	pendingChangeCount?: number;
	submitting?: boolean;
	/** 是否可处理（无待办任务时为只读） */
	canDecide: boolean;
	/** 当前节点允许回退到的上游节点（为空时只有「退回发起人」） */
	returnTargets?: ReadonlyArray<{ id: string; name: string }>;
	onDecide: (action: DecideAction, comment: string) => Promise<void> | void;
	/** 回退到指定节点（选择了目标时触发，而非退回发起人） */
	onReturnTo?: (targetNodeId: string, comment: string) => Promise<void> | void;
	onTransfer?: () => void;
	onAddSign?: () => void;
	/** 意见模板：点一下填入意见框，可再编辑 */
	commentTemplates?: ReadonlyArray<{ id: string; text: string }>;
	/** 附件上传插槽（宿主注入，避免包耦合文件服务） */
	attachments?: ReactNode;
}

export function ApprovalActionBar({
	nodeName,
	commentRequired = false,
	pendingChangeCount = 0,
	submitting = false,
	canDecide,
	returnTargets = [],
	onDecide,
	onReturnTo,
	onTransfer,
	onAddSign,
	commentTemplates = [],
	attachments,
}: ApprovalActionBarProps) {
	const [comment, setComment] = useState("");
	const [returnTarget, setReturnTarget] = useState<string | undefined>();
	const [error, setError] = useState<string | null>(null);

	if (!canDecide) {
		return (
			<Alert
				type="info"
				showIcon
				message="当前没有待你处理的任务"
				description="该单据可能已由他人处理，或你只是查看者。"
			/>
		);
	}

	const submit = async (action: DecideAction): Promise<void> => {
		if (action !== "approve" && !comment.trim()) {
			setError(action === "reject" ? "驳回必须填写意见" : "退回必须填写原因");
			return;
		}
		if (action === "approve" && commentRequired && !comment.trim()) {
			setError("本节点要求填写审批意见");
			return;
		}
		setError(null);
		// 选择回退目标时走「回退到节点」，否则保持「退回发起人」
		if (action === "return" && returnTarget && onReturnTo) {
			await onReturnTo(returnTarget, comment.trim());
			return;
		}
		await onDecide(action, comment.trim());
	};

	return (
		<Space direction="vertical" size={12} className="w-full">
			{nodeName ? (
				<Typography.Text type="secondary">当前节点：{nodeName}</Typography.Text>
			) : null}
			{pendingChangeCount > 0 ? (
				<Alert
					type="warning"
					showIcon
					message={`你将修改 ${pendingChangeCount} 个字段`}
					description="提交审批后字段变更会记入审批记录，后续节点与发起人均可见。"
				/>
			) : null}
			{commentTemplates.length > 0 ? (
				<Space wrap size={6}>
					{commentTemplates.map((template) => (
						<Button
							key={template.id}
							size="small"
							onClick={() => setComment(template.text)}
						>
							{template.text}
						</Button>
					))}
				</Space>
			) : null}
			<Input.TextArea
				value={comment}
				onChange={(event) => setComment(event.target.value)}
				placeholder={
					commentRequired ? "审批意见（必填）" : "审批意见（驳回/退回必填）"
				}
				autoSize={{ minRows: 2, maxRows: 5 }}
				maxLength={2000}
				showCount
			/>
			{attachments}
			{returnTargets.length > 0 && canDecide ? (
				<Select
					allowClear
					placeholder="退回目标：默认退回发起人"
					style={{ width: "100%" }}
					value={returnTarget}
					options={returnTargets.map((target) => ({
						value: target.id,
						label: `回退到「${target.name}」`,
					}))}
					onChange={(value) => setReturnTarget(value)}
				/>
			) : null}
			{error ? <Alert type="error" showIcon message={error} /> : null}
			<Space wrap>
				<Button
					type="primary"
					loading={submitting}
					onClick={() => void submit("approve")}
				>
					同意
				</Button>
				<Button
					danger
					loading={submitting}
					onClick={() => void submit("reject")}
				>
					驳回
				</Button>
				<Button loading={submitting} onClick={() => void submit("return")}>
					退回修改
				</Button>
				{onTransfer ? (
					<Button type="link" onClick={onTransfer}>
						转交
					</Button>
				) : null}
				{onAddSign ? (
					<Button type="link" onClick={onAddSign}>
						加签
					</Button>
				) : null}
			</Space>
		</Space>
	);
}
