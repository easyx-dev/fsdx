/**
 * 客户端注册页（/portal/register，antd SPA，独立窗口）
 */
import {
	LockOutlined,
	MailOutlined,
	SafetyOutlined,
	UserOutlined,
} from "@ant-design/icons";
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
	clientRegisterSFn,
	getCurrentClientSFn,
} from "#/client/sfns/client-auth.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/register")({
	// 已登录用户不需要注册页：与登录页同口径直接进工作台
	beforeLoad: async () => {
		const user = await getCurrentClientSFn();
		if (user) throw redirect({ to: "/portal" });
	},
	component: ClientRegisterPage,
});

interface RegisterValues {
	username: string;
	email: string;
	password: string;
	captcha: string;
}

function ClientRegisterPage() {
	const navigate = useNavigate();
	const [submitting, setSubmitting] = useState(false);
	const [email, setEmail] = useState("");

	const handleSubmit = async (values: RegisterValues) => {
		setSubmitting(true);
		const [result] = await sfnUnwrap(clientRegisterSFn({ data: values }));
		setSubmitting(false);
		if (!result) return;
		if (!result.success) {
			antdMessage.error(result.message || "注册失败");
			return;
		}
		antdMessage.success("注册成功，请登录");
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
							注册账号
						</Typography.Title>
						<Typography.Text type="secondary">
							注册后由管理员分配角色与权限
						</Typography.Text>
					</div>

					<Form<RegisterValues>
						layout="vertical"
						requiredMark={false}
						onFinish={(values) => void handleSubmit(values)}
					>
						<Form.Item
							name="username"
							label="用户名"
							rules={[{ required: true, message: "请输入用户名" }]}
						>
							<Input prefix={<UserOutlined />} autoComplete="username" />
						</Form.Item>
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
							name="password"
							label="密码"
							rules={[
								{ required: true, message: "请输入密码" },
								{ min: 6, message: "密码至少 6 位" },
							]}
						>
							<Input.Password
								prefix={<LockOutlined />}
								autoComplete="new-password"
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
						<Button type="primary" htmlType="submit" block loading={submitting}>
							<span>
								<SafetyOutlined /> 注册
							</span>
						</Button>
					</Form>

					<Link to="/portal/login" search={{ redirect: undefined }}>
						已有账号，去登录
					</Link>
				</Space>
			</Card>
		</div>
	);
}
