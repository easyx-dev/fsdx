/**
 * 客户端登录页（/portal/login，antd SPA，独立窗口不套门户导航）
 */
import { LockOutlined, UserOutlined } from "@ant-design/icons";
import { message as antdMessage } from "@fsdx/ui-spa/antd-static";
import {
	createFileRoute,
	Link,
	redirect,
	useNavigate,
} from "@tanstack/react-router";
import { Button, Card, Form, Input, Space, Typography } from "antd";
import { useState } from "react";
import type { z } from "zod";
import { useClientAuth } from "#/client/components/portal/ClientAuthProvider";
import {
	type clientLoginSchema,
	clientLoginSFn,
	getCurrentClientSFn,
} from "#/client/sfns/client-auth.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/login")({
	validateSearch: (search: Record<string, unknown>) => ({
		redirect: typeof search.redirect === "string" ? search.redirect : undefined,
	}),
	beforeLoad: async () => {
		const user = await getCurrentClientSFn();
		// 登录态统一进工作台；回跳目标只接受站内门户，避免开放重定向
		if (user) throw redirect({ to: "/portal" });
	},
	component: ClientLoginPage,
});

type LoginValues = z.infer<typeof clientLoginSchema>;

function ClientLoginPage() {
	const navigate = useNavigate();
	const { refetch } = useClientAuth();
	const [submitting, setSubmitting] = useState(false);

	const handleSubmit = async (values: LoginValues) => {
		setSubmitting(true);
		const [result] = await sfnUnwrap(clientLoginSFn({ data: values }));
		setSubmitting(false);
		if (!result) return;
		if (!result.success) {
			antdMessage.error(result.message || "登录失败");
			return;
		}
		refetch();
		void navigate({ to: "/portal" });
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
			<Card style={{ width: 380 }}>
				<Space direction="vertical" size={16} style={{ width: "100%" }}>
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							登录
						</Typography.Title>
						<Typography.Text type="secondary">登录后进入工作台</Typography.Text>
					</div>

					<Form<LoginValues>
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
							name="password"
							label="密码"
							rules={[{ required: true, message: "请输入密码" }]}
						>
							<Input.Password
								prefix={<LockOutlined />}
								autoComplete="current-password"
							/>
						</Form.Item>
						<Button type="primary" htmlType="submit" block loading={submitting}>
							登录
						</Button>
					</Form>

					<Space size={12}>
						<Link to="/portal/register">注册账号</Link>
						<Link to="/portal/forgot-password">忘记密码</Link>
					</Space>
				</Space>
			</Card>
		</div>
	);
}
