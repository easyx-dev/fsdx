/**
 * 实例处置弹窗：终止与挂起共用一套原因输入
 *
 * 两种动作都要留原因（审计与后续排查用），差异只在标题、说明与确认按钮的危险态。
 */

import { Input, Modal, Typography } from "antd";

/** 处置方式：终止（不可恢复）或挂起（可恢复） */
export type InstanceActionMode = "cancel" | "suspend";

export interface InstanceActionModalProps {
	/** 为空表示关闭弹窗 */
	mode: InstanceActionMode | null;
	submitting: boolean;
	reason: string;
	onReasonChange: (reason: string) => void;
	onCancel: () => void;
	onSubmit: () => void;
}

export function InstanceActionModal({
	mode,
	submitting,
	reason,
	onReasonChange,
	onCancel,
	onSubmit,
}: InstanceActionModalProps) {
	return (
		<Modal
			open={mode !== null}
			title={mode === "suspend" ? "挂起审批" : "终止审批"}
			confirmLoading={submitting}
			onCancel={onCancel}
			onOk={onSubmit}
			okButtonProps={{
				danger: mode === "cancel",
				disabled: !reason.trim(),
			}}
			destroyOnHidden
		>
			<Typography.Paragraph>
				{mode === "suspend"
					? "挂起后任务不可处理、超时与催办暂停，恢复后从原位置继续。请填写原因："
					: "终止后所有未处理任务会关闭，业务单据置为「已终止」。请填写原因："}
			</Typography.Paragraph>
			<Input.TextArea
				value={reason}
				onChange={(event) => onReasonChange(event.target.value)}
				rows={3}
				maxLength={500}
				showCount
			/>
		</Modal>
	);
}
