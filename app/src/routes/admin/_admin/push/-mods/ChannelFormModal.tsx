/**
 * 渠道表单弹窗：按渠道类型切换配置字段（邮件 / 短信 / 机器人 / HTTP）
 *
 * 凭据以明文保存且在管理端**回显原文**（见 docs/push-system.md DR-1）：凭据填错时能直接看到并改，
 * 不必删渠道重建；清空字段即清除该凭据。只有管理端可达（SFn 受 `push:channel` 权限保护）。
 */
import { Form, Input, InputNumber, Modal, Select, Switch } from "antd";
import { useEffect } from "react";
import type { PushChannelListItem } from "#/services/push/push-config.server";

interface ChannelFormModalProps {
	open: boolean;
	saving: boolean;
	/** 编辑目标；为空表示新建 */
	editing: PushChannelListItem | null;
	form: ReturnType<typeof Form.useForm>[0];
	onOk: () => void;
	onCancel: () => void;
}

/** 渠道类型下拉项 */
const TYPE_OPTIONS = [
	{ value: "email", label: "邮件（SMTP）" },
	{ value: "sms", label: "短信（阿里云）" },
	{ value: "dingtalk", label: "钉钉机器人" },
	{ value: "wecom", label: "企微机器人" },
	{ value: "feishu", label: "飞书机器人" },
	{ value: "http", label: "自定义 HTTP" },
];

/** 渠道配置表单：标题随编辑态变化，类型在编辑时锁定（改类型等于换成另一条通道） */
export function ChannelFormModal({
	open,
	saving,
	editing,
	form,
	onOk,
	onCancel,
}: ChannelFormModalProps) {
	const type = Form.useWatch("type", form) ?? "email";

	useEffect(() => {
		if (!open) return;
		if (!editing) {
			form.resetFields();
			form.setFieldsValue({ type: "email", enabled: true, port: 587 });
		}
	}, [open, editing, form]);

	return (
		<Modal
			title={editing ? `编辑渠道「${editing.name}」` : "新建推送渠道"}
			open={open}
			onOk={onOk}
			onCancel={onCancel}
			confirmLoading={saving}
			okText="保存"
			cancelText="取消"
			width={640}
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
						extra="策略与代码引用此标识，保存后不可修改"
					>
						<Input placeholder="如 default-email" maxLength={50} />
					</Form.Item>
				)}
				<Form.Item
					name="name"
					label="名称"
					rules={[{ required: true, message: "请填写名称" }]}
				>
					<Input
						placeholder="如 默认邮件通道 / 阿里云-验证码"
						maxLength={100}
					/>
				</Form.Item>
				<Form.Item name="type" label="类型" rules={[{ required: true }]}>
					<Select options={TYPE_OPTIONS} disabled={Boolean(editing)} />
				</Form.Item>
				<Form.Item name="enabled" label="启用" valuePropName="checked">
					<Switch />
				</Form.Item>

				{type === "email" && <EmailFields editing={editing} />}
				{type === "sms" && <SmsFields editing={editing} />}
				{RobotOrHttpFields(type, editing)}
			</Form>
		</Modal>
	);
}

/** 邮件渠道字段 */
function EmailFields({ editing }: { editing: PushChannelListItem | null }) {
	return (
		<>
			<Form.Item
				name="host"
				label="SMTP 主机"
				rules={[{ required: true, message: "请填写 SMTP 主机" }]}
			>
				<Input placeholder="smtp.example.com" />
			</Form.Item>
			<Form.Item name="port" label="端口" rules={[{ required: true }]}>
				<InputNumber min={1} max={65535} style={{ width: "100%" }} />
			</Form.Item>
			<Form.Item name="secure" label="SSL/TLS" valuePropName="checked">
				<Switch />
			</Form.Item>
			<Form.Item name="user" label="账号">
				<Input placeholder="登录账号（无认证可留空）" />
			</Form.Item>
			<Form.Item
				name="password"
				label="密码"
				extra={editing ? "已回显当前密码，清空即清除" : undefined}
			>
				<Input.Password placeholder="SMTP 密码" />
			</Form.Item>
			<Form.Item
				name="from"
				label="发件人"
				rules={[
					{ required: true, message: "请填写发件人邮箱" },
					{ type: "email", message: "请填写合法的邮箱地址" },
				]}
				extra="与登录账号可以不同（多数 SMTP 要求它是账号本身或已授权的别名）"
			>
				<Input placeholder="noreply@example.com" />
			</Form.Item>
			<Form.Item name="replyTo" label="回复地址">
				<Input placeholder="选填，收件人点「回复」时的地址" />
			</Form.Item>
		</>
	);
}

/** 短信渠道字段（阿里云）：一个账号一条渠道，模板在账号下维护 */
function SmsFields({ editing }: { editing: PushChannelListItem | null }) {
	return (
		<>
			<Form.Item name="signName" label="短信签名">
				<Input placeholder="阿里云控制台审核通过的签名" />
			</Form.Item>
			<Form.Item name="accessKeyId" label="AccessKey ID">
				<Input placeholder="LTAI..." />
			</Form.Item>
			<Form.Item
				name="accessKeySecret"
				label="AccessKey Secret"
				extra={editing ? "已回显当前密钥，清空即清除" : undefined}
			>
				<Input.Password placeholder="AccessKey Secret" />
			</Form.Item>
			<Form.Item
				name="templateId"
				label="验证码模板 ID"
				extra="服务商控制台的模板 ID；变量顺序固定为 code"
			>
				<Input placeholder="SMS_123456789" />
			</Form.Item>
		</>
	);
}

/** 机器人 / HTTP 渠道字段 */
function RobotOrHttpFields(type: string, editing: PushChannelListItem | null) {
	if (type === "dingtalk" || type === "wecom" || type === "feishu") {
		return (
			<>
				<Form.Item
					name="target"
					label="机器人地址"
					rules={[{ required: true, message: "请填写机器人 Webhook 地址" }]}
				>
					<Input placeholder="https://..." />
				</Form.Item>
				<Form.Item
					name="token"
					label="加签密钥"
					extra={editing ? "已回显当前密钥，清空即清除" : "启用「加签」时填写"}
				>
					<Input.Password placeholder="SEC..." />
				</Form.Item>
				<Form.Item name="messageType" label="消息类型" initialValue="text">
					<Select
						options={[
							{ value: "text", label: "纯文本" },
							{ value: "markdown", label: "Markdown" },
						]}
					/>
				</Form.Item>
			</>
		);
	}

	if (type !== "http") return null;
	return (
		<>
			<Form.Item
				name="target"
				label="目标地址"
				rules={[{ required: true, message: "请填写目标地址" }]}
			>
				<Input placeholder="https://api.example.com/notify" />
			</Form.Item>
			<Form.Item name="method" label="请求方法" initialValue="POST">
				<Select
					options={[
						{ value: "POST", label: "POST" },
						{ value: "PUT", label: "PUT" },
						{ value: "GET", label: "GET" },
					]}
				/>
			</Form.Item>
			<Form.Item name="authType" label="鉴权方式" initialValue="none">
				<Select
					options={[
						{ value: "none", label: "无" },
						{ value: "bearer", label: "Bearer Token" },
						{ value: "basic", label: "Basic（user:password）" },
						{ value: "hmac", label: "HMAC-SHA256 签名" },
					]}
				/>
			</Form.Item>
			<Form.Item name="token" label="令牌 / 密钥">
				<Input.Password placeholder="按鉴权方式填写" />
			</Form.Item>
			<Form.Item
				name="successPath"
				label="成功判定路径"
				extra="响应 JSON 中表示成功的字段路径（如 data.ok），留空则只看 2xx"
			>
				<Input placeholder="code" />
			</Form.Item>
			<Form.Item
				name="bodyTemplate"
				label="请求体模板"
				extra="留空则发送 { title, content, time }；可用 {{title}} / {{content}} / {{变量}}"
			>
				<Input.TextArea
					rows={3}
					placeholder='{"text":"{{title}} {{content}}"}'
				/>
			</Form.Item>
		</>
	);
}
