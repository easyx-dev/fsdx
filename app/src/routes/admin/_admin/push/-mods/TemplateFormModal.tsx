/**
 * 模板编辑弹窗：正文用 `{{变量}}` 占位符，变量清单用于表单提示与渲染校验
 */
import { Form, Input, Modal, Select, Switch, Typography } from "antd";
import { useEffect } from "react";
import type { PushTemplateRecord } from "#/services/push/push-config.server";
import { extractVariables } from "#/services/push/push-render";

interface TemplateFormModalProps {
	open: boolean;
	saving: boolean;
	editing: PushTemplateRecord | null;
	form: ReturnType<typeof Form.useForm>[0];
	onOk: () => void;
	onCancel: () => void;
}

export function TemplateFormModal({
	open,
	saving,
	editing,
	form,
	onOk,
	onCancel,
}: TemplateFormModalProps) {
	const content = Form.useWatch("content", form) as string | undefined;
	const title = Form.useWatch("title", form) as string | undefined;

	useEffect(() => {
		if (!open) return;
		if (!editing) {
			form.resetFields();
			form.setFieldsValue({ format: "text", enabled: true });
		}
	}, [open, editing, form]);

	const detected = extractVariables(`${title ?? ""}\n${content ?? ""}`);

	return (
		<Modal
			title={editing ? `编辑模板「${editing.name}」` : "新建推送模板"}
			open={open}
			onOk={onOk}
			onCancel={onCancel}
			confirmLoading={saving}
			okText="保存"
			cancelText="取消"
			width={680}
			destroyOnHidden
		>
			<Form form={form} layout="vertical" style={{ marginTop: 16 }}>
				{!editing && (
					<Form.Item
						name="code"
						label="标识"
						rules={[
							{ required: true, message: "请填写标识" },
							{
								pattern: /^[a-z0-9][a-z0-9-]*$/,
								message: "只允许小写字母、数字与中划线",
							},
						]}
						extra="调用方以标识引用模板，保存后不可修改"
					>
						<Input placeholder="如 verify-code-email" maxLength={50} />
					</Form.Item>
				)}
				<Form.Item
					name="name"
					label="名称"
					rules={[{ required: true, message: "请填写名称" }]}
				>
					<Input maxLength={100} />
				</Form.Item>
				<Form.Item name="channelType" label="适用渠道">
					<Select
						allowClear
						placeholder="留空表示通用"
						options={[
							{ value: "email", label: "邮件" },
							{ value: "sms", label: "短信（模板由服务商控制）" },
							{ value: "wecom", label: "企微机器人" },
							{ value: "dingtalk", label: "钉钉机器人" },
							{ value: "feishu", label: "飞书机器人" },
							{ value: "http", label: "自定义 HTTP" },
						]}
					/>
				</Form.Item>
				<Form.Item name="format" label="格式" rules={[{ required: true }]}>
					<Select
						options={[
							{ value: "text", label: "纯文本" },
							{ value: "markdown", label: "Markdown" },
							{ value: "html", label: "HTML（邮件）" },
						]}
					/>
				</Form.Item>
				<Form.Item name="title" label="标题">
					<Input maxLength={300} placeholder="可用 {{变量}}" />
				</Form.Item>
				<Form.Item
					name="content"
					label="正文"
					rules={[{ required: true, message: "请填写正文" }]}
				>
					<Input.TextArea rows={6} placeholder="可用 {{变量}} 占位符" />
				</Form.Item>
				<Form.Item name="variables" label="声明的变量">
					<Select mode="tags" placeholder="回车添加，如 code" />
				</Form.Item>
				<Typography.Text type="secondary">
					正文中检测到的变量：{detected.length > 0 ? detected.join("、") : "无"}
					；缺变量时按空值渲染并记 warn（不会阻断投递）
				</Typography.Text>
				<Form.Item
					name="enabled"
					label="启用"
					valuePropName="checked"
					style={{ marginTop: 12 }}
				>
					<Switch />
				</Form.Item>
				<Form.Item name="description" label="说明">
					<Input.TextArea rows={2} maxLength={500} />
				</Form.Item>
			</Form>
		</Modal>
	);
}
