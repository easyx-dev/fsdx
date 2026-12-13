/**
 * 客户端找回密码页（/portal/forgot-password，antd SPA，独立窗口）
 */
import { LockOutlined, MailOutlined } from "@ant-design/icons";
import { message as antdMessage } from "@fsdx/ui-spa/antd-static";
import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/react-router";
import { Button, Card, Form, Input, Space, Typography } from "antd";
import { useState } from "react";
import { CaptchaField } from "#/client/components/portal/CaptchaField";
import {
	getCurrentClientSFn,
	resetClientPasswordSFn,
} from "#/client/sfns/client-auth.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/forgot-password")({
	// 已登录用户不需要找回密码页：与登录页同口径直接进工作台
	beforeLoad: async () => {
		const user = await getCurrentClientSFn();
		if (user) throw redirect({ to: "/portal" });
	},
	component: ClientForgotPasswordPage,
});

interface ForgotValues {
	email: string;
	captcha: string;
	password: string;
	confirmPassword: string;
}

function ClientForgotPasswordPage() {
	const navigate = useNavigate();
	const [submitting, setSubmitting] = useState(false);
	const [email, setEmail] = useState("");

	const handleSubmit = async (values: ForgotValues) => {
		setSubmitting(true);
		const [result] = await sfnUnwrap(resetClientPasswordSFn({ data: values }));
		setSubmitting(false);
		if (!result) return;
		if (!result.success) {
			antdMessage.error(result.message || "重置失败");
			return;
		}
		antdMessage.success("密码已重置，请使用新密码登录");
		void navigate({ to: "/portal/login", search: { redirect: undefined } });
	};

	return (
		<div
			style={{
				minHeight: "100vh",
				display: "flex",
				alignItems: "center",
				justifyContent: "center",
				padding: 24,
			}}
		>
			<Card style={{ width: 420 }}>
				<Space direction="vertical" size={16} style={{ width: "100%" }}>
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							找回密码
						</Typography.Title>
						<Typography.Text type="secondary">
							通过注册邮箱收取验证码后设置新密码
						</Typography.Text>
					</div>

					<Form<ForgotValues>
						layout="vertical"
						requiredMark={false}
						onFinish={(values) => void handleSubmit(values)}
					>
						<Form.Item
							name="email"
							label="邮箱"
							rules={[
								{ required: true, message: "请输入邮箱" },
								{ type: "email", message: "邮箱格式不正确" },
							]}
						>
							<Input
								prefix={<MailOutlined />}
								autoComplete="email"
								onChange={(event) => setEmail(event.target.value)}
							/>
						</Form.Item>
						<Form.Item
							name="captcha"
							label="邮箱验证码"
							rules={[
								{ required: true, message: "请输入验证码" },
								{ len: 6, message: "验证码为 6 位" },
							]}
						>
							<CaptchaField
								email={email}
								onMessage={(text) => antdMessage.info(text)}
							/>
						</Form.Item>
						<Form.Item
							name="password"
							label="新密码"
							rules={[
								{ required: true, message: "请输入新密码" },
								{ min: 6, message: "密码至少 6 位" },
							]}
						>
							<Input.Password
								prefix={<LockOutlined />}
								autoComplete="new-password"
							/>
						</Form.Item>
						<Form.Item
							name="confirmPassword"
							label="确认新密码"
							dependencies={["password"]}
							rules={[
								{ required: true, message: "请确认新密码" },
								({ getFieldValue }) => ({
									validator: async (_rule, value: string) => {
										if (!value || getFieldValue("password") === value) return;
										throw new Error("两次输入的密码不一致");
									},
								}),
							]}
						>
							<Input.Password
								prefix={<LockOutlined />}
								autoComplete="new-password"
							/>
						</Form.Item>
						<Button type="primary" htmlType="submit" block loading={submitting}>
							重置密码
						</Button>
					</Form>

					<Link to="/portal/login" search={{ redirect: undefined }}>
						返回登录
					</Link>
				</Space>
			</Card>
		</div>
	);
}
