/**
 * 组织创建 / 编辑弹窗：编码 + 名称 + 说明
 */
import type { FormInstance } from "antd";
import { Form, Input } from "antd";
import { AdminFormModal, FORM_MODAL_WIDTH } from "#/client/components/admin";

/** 表单 <form id>：弹窗底部按钮据此触发提交 */
const FORM_ID = "client-org-form";

/** 组织表单值 */
export interface OrgFormValues {
	code: string;
	name: string;
	description?: string;
}

interface OrgFormModalProps {
	open: boolean;
	/** 仅需 id 判断新建 / 编辑，数据由树节点提供 */
	editing: { id: string } | null;
	form: FormInstance;
	onCancel: () => void;
	submitting?: boolean;
	onSubmit: (values: OrgFormValues) => void;
}

export function OrgFormModal({
	open,
	editing,
	form,
	onCancel,
	submitting,
	onSubmit,
}: OrgFormModalProps) {
	return (
		<AdminFormModal
			entityName="组织"
			id={editing?.id}
			open={open}
			onClose={onCancel}
			formId={FORM_ID}
			submitting={submitting}
			width={FORM_MODAL_WIDTH.base}
		>
			<Form<OrgFormValues>
				id={FORM_ID}
				form={form}
				layout="vertical"
				onFinish={onSubmit}
			>
				<Form.Item
					name="code"
					label="编码"
					extra="全局唯一，仅支持字母、数字、连字符与下划线"
					rules={[
						{ required: true, message: "请输入组织编码" },
						{
							pattern: /^[A-Za-z0-9_-]+$/,
							message: "仅支持字母、数字、连字符与下划线",
						},
					]}
				>
					<Input placeholder="如 HQ" maxLength={50} />
				</Form.Item>
				<Form.Item
					name="name"
					label="名称"
					rules={[{ required: true, message: "请输入组织名称" }]}
				>
					<Input placeholder="如 总部" maxLength={50} />
				</Form.Item>
				<Form.Item name="description" label="说明">
					<Input.TextArea rows={2} placeholder="组织说明（可选）" />
				</Form.Item>
			</Form>
		</AdminFormModal>
	);
}
