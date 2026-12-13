/**
 * 门户工作台：登录后的落地页
 *
 * 基座只提供账号概览与自助入口；业务模块（表单、审批、待办等）在衍生项目中
 * 追加自己的卡片与导航项。
 */
import { ApiOutlined, ArrowRightOutlined } from "@ant-design/icons";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Card, Col, Descriptions, Row, Space, Typography } from "antd";
import { PortalPage } from "#/client/components/portal";
import { useClientAuth } from "#/client/components/site";

export const Route = createFileRoute("/portal/_portal/")({
	component: PortalHomePage,
});

const SHORTCUTS = [
	{
		key: "integrations",
		title: "我的集成",
		description: "创建用户令牌应用，代表本人调用开放 API",
		icon: <ApiOutlined />,
		to: "/portal/integrations",
	},
];

function PortalHomePage() {
	const { user } = useClientAuth();
	const navigate = useNavigate();

	return (
		<PortalPage>
			<Space orientation="vertical" size={16} style={{ width: "100%" }}>
				<div>
					<Typography.Title level={4} style={{ marginBottom: 4 }}>
						工作台
					</Typography.Title>
					<Typography.Text type="secondary">
						账号与自助能力入口；业务办理入口由项目按需接入
					</Typography.Text>
				</div>

				<Card title="账号信息" styles={{ body: { paddingTop: 16 } }}>
					<Descriptions column={2} size="small">
						<Descriptions.Item label="用户名">
							{user?.username ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="邮箱">
							{user?.email ?? "—"}
						</Descriptions.Item>
					</Descriptions>
				</Card>

				<Row gutter={[16, 16]}>
					{SHORTCUTS.map((item) => (
						<Col key={item.key} xs={24} md={12} lg={8}>
							<Card
								hoverable
								onClick={() => void navigate({ to: item.to })}
								styles={{ body: { minHeight: 96 } }}
							>
								<Space orientation="vertical" size={4}>
									<Typography.Text strong>
										{item.icon} {item.title}
									</Typography.Text>
									<Typography.Text type="secondary">
										{item.description}
									</Typography.Text>
									<Typography.Link>
										进入 <ArrowRightOutlined />
									</Typography.Link>
								</Space>
							</Card>
						</Col>
					))}
				</Row>
			</Space>
		</PortalPage>
	);
}
