/**
 * 测试发送弹窗：对指定渠道直发一条，仍落投递记录（可在投递记录页查到）
 */
import { Form, Input, Modal } from "antd";
import { useEffect } from "react";
import type { PushChannelListItem } from "#/services/push/push-config.server";

interface TestSendModalProps {
	open: boolean;
	sending: boolean;
	channel: PushChannelListItem | null;
	form: ReturnType<typeof Form.useForm>[0];
	onOk: () => void;
	onCancel: () => void;
}

/** 端点类渠道不需要填写接收地址 */
const ENDPOINT_TYPES = new Set(["dingtalk", "wecom", "feishu", "http"]);

export function TestSendModal({
	open,
	sending,
	channel,
	form,
	onOk,
	onCancel,
}: TestSendModalProps) {
	const needsAddress = channel ? !ENDPOINT_TYPES.has(channel.type) : true;

	useEffect(() => {
		if (!open) return;
		form.resetFields();
		form.setFieldsValue({
			title: "测试推送",
			content: `这是一条来自管理端的测试消息（${new Date().toLocaleString("zh-CN")}）`,
		});
	}, [open, form]);

	return (
		<Modal
			title={`测试发送 · ${channel?.name ?? ""}`}
			open={open}
			onOk={onOk}
			onCancel={onCancel}
			confirmLoading={sending}
			okText="发送"
			cancelText="取消"
			width={560}
			destroyOnHidden
		>
			<Form form={form} layout="vertical" style={{ marginTop: 16 }}>
				{needsAddress && (
					<Form.Item
						name="address"
						label="接收地址"
						rules={[{ required: true, message: "请填写接收地址" }]}
					>
						<Input
							placeholder={channel?.type === "sms" ? "手机号" : "邮箱地址"}
						/>
					</Form.Item>
				)}
				<Form.Item name="title" label="标题">
					<Input maxLength={300} />
				</Form.Item>
				<Form.Item
					name="content"
					label="内容"
					rules={[{ required: true, message: "请填写内容" }]}
				>
					<Input.TextArea rows={4} />
				</Form.Item>
			</Form>
		</Modal>
	);
}

export { ENDPOINT_TYPES };
