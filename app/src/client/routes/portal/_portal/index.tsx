/**
 * 门户表单中心：展示已发布表单，进入填写页
 */
import { EditOutlined, SearchOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { formatDateTimeValue } from "@fsdx/ui-spa/table";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	Button,
	Card,
	Col,
	Empty,
	Input,
	Row,
	Space,
	Tag,
	Typography,
} from "antd";
import { useMemo, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { listPortalFormsSFn } from "#/client/sfns/form-engine-portal.functions";
export const Route = createFileRoute("/portal/_portal/")({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async () => ({ forms: await listPortalFormsSFn() }),
	component: PortalFormsPage,
});

interface PortalFormRow {
	id: string;
	code: string;
	name: string;
	description: string | null;
	version: number;
	updatedAt: string | Date;
}

function PortalFormsPage() {
	const forms = Route.useLoaderData().forms as PortalFormRow[];
	const navigate = useNavigate();
	const [keyword, setKeyword] = useState("");

	const filtered = useMemo(() => {
		const text = keyword.trim().toLowerCase();
		if (!text) return forms;
		return forms.filter(
			(form) =>
				form.name.toLowerCase().includes(text) ||
				form.code.toLowerCase().includes(text),
		);
	}, [forms, keyword]);

	const handleFill = (form: PortalFormRow) => {
		if (!form.id) {
			message.error("表单数据异常，请刷新重试");
			return;
		}
		void navigate({
			to: "/portal/form-engine/$id",
			params: { id: form.id },
		});
	};

	return (
		<PortalPage>
			<Space orientation="vertical" size={16} style={{ width: "100%" }}>
				<div>
					<Typography.Title level={4} style={{ marginBottom: 4 }}>
						表单中心
					</Typography.Title>
					<Typography.Text type="secondary">
						选择表单发起申请；未提交的内容可先存为草稿，之后在「我的数据」继续填写
					</Typography.Text>
				</div>

				<Input
					allowClear
					prefix={<SearchOutlined />}
					placeholder="搜索表单名称或编码"
					value={keyword}
					onChange={(event) => setKeyword(event.target.value)}
					style={{ maxWidth: 320 }}
				/>

				{filtered.length === 0 ? (
					<Empty description="暂无可用表单" />
				) : (
					<Row gutter={[16, 16]}>
						{filtered.map((form) => (
							<Col key={form.id} xs={24} md={12} lg={8}>
								<Card
									title={form.name}
									extra={<Tag>v{form.version}</Tag>}
									styles={{ body: { minHeight: 96 } }}
									actions={[
										<Button
											key="fill"
											type="link"
											icon={<EditOutlined />}
											onClick={() => handleFill(form)}
										>
											填写
										</Button>,
									]}
								>
									<Typography.Paragraph
										type="secondary"
										ellipsis={{ rows: 2 }}
										style={{ marginBottom: 8 }}
									>
										{form.description || "暂无说明"}
									</Typography.Paragraph>
									<Typography.Text type="secondary" style={{ fontSize: 12 }}>
										编码 {form.code} · 更新于{" "}
										{formatDateTimeValue(form.updatedAt) ?? "—"}
									</Typography.Text>
								</Card>
							</Col>
						))}
					</Row>
				)}
			</Space>
		</PortalPage>
	);
}
