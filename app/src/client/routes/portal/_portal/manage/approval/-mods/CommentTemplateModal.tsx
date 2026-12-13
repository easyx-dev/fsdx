/**
 * 意见模板编辑弹窗：正文与适用动作
 *
 * 表单实例与提交动作由路由页持有；适用动作取值为空表示所有动作都可用。
 */

import type { FormInstance } from "antd";
import { Form, Input, Modal, Select } from "antd";
import type { ApprovalCommentAction } from "#/services/approval/approval-comment.server";

/** 适用动作的中文文案：列表与弹窗共用 */
export const COMMENT_ACTION_LABELS: Record<ApprovalCommentAction, string> = {
	approve: "同意",
	reject: "驳回",
	return: "退回",
};

/** 弹窗内可选的动作项 */
export const COMMENT_ACTION_OPTIONS = (
	["approve", "reject", "return"] as ApprovalCommentAction[]
).map((action) => ({
	value: action,
	label: COMMENT_ACTION_LABELS[action],
}));

export interface CommentTemplateForm {
	text: string;
	actions: ApprovalCommentAction[];
}

export interface CommentTemplateModalProps {
	open: boolean;
	/** 编辑态标题与新建态标题不同 */
	editing: boolean;
	saving: boolean;
	form: FormInstance<CommentTemplateForm>;
	onCancel: () => void;
	onSubmit: () => void;
}

export function CommentTemplateModal({
	open,
	editing,
	saving,
	form,
	onCancel,
	onSubmit,
}: CommentTemplateModalProps) {
	return (
		<Modal
			open={open}
			title={editing ? "编辑意见模板" : "新建意见模板"}
			confirmLoading={saving}
			onCancel={onCancel}
			onOk={onSubmit}
		>
			<Form form={form} layout="vertical">
				<Form.Item
					name="text"
					label="意见正文"
					rules={[{ required: true, message: "请填写意见正文" }]}
				>
					<Input maxLength={200} placeholder="如：材料不全，请补充后重新提交" />
				</Form.Item>
				<Form.Item name="actions" label="适用动作">
					<Select
						mode="multiple"
						allowClear
						placeholder="不选表示所有动作都可用"
						options={COMMENT_ACTION_OPTIONS}
					/>
				</Form.Item>
			</Form>
		</Modal>
	);
}
