/**
 * 我的集成：用户令牌应用（client_id / client_secret 换 token，代表本人调用开放 API）
 */

import { EyeOutlined, PlusOutlined, SyncOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import {
	actionsWidth,
	COLUMN_WIDTH,
	type ProColumnType,
	ProTable,
	TableOperate,
} from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import {
	Alert,
	Button,
	Form,
	Input,
	Modal,
	Popconfirm,
	Space,
	Switch,
	Typography,
} from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	createMyApiClientSFn,
	deleteMyApiClientSFn,
	getMyApiClientListSFn,
	revealMyApiClientSecretSFn,
	rotateMyApiClientSecretSFn,
	updateMyApiClientSFn,
} from "#/client/sfns/api-client.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/_portal/integrations")({
	loader: async () => getMyApiClientListSFn(),
	component: MyIntegrationsPage,
});

/** 列表行（与服务端列表视图一致，不含完整密钥） */
interface ApiClientRow {
	id: string;
	name: string;
	description: string | null;
	clientId: string;
	clientSecretPrefix: string;
	isEnabled: boolean;
	lastUsedAt: string | Date | null;
	createdAt: string | Date;
}

const TOKEN_TTL_HINT =
	"令牌有效期 2 小时，到期用 client_id / client_secret 重新换取；请求头带 Authorization: Bearer <access_token>。";

function MyIntegrationsPage() {
	const initial = Route.useLoaderData() as ApiClientRow[];
	const [rows, setRows] = useState<ApiClientRow[]>(initial);
	const [open, setOpen] = useState(false);
	const [created, setCreated] = useState<{
		clientId: string;
		clientSecret: string;
	} | null>(null);
	const [rotated, setRotated] = useState<string | null>(null);
	/** 手动查看的密钥（点击「查看」后按需请求返回，关闭即丢弃） */
	const [revealed, setRevealed] = useState<{
		name: string;
		clientSecret: string;
	} | null>(null);
	const [form] = Form.useForm<{ name: string; description?: string }>();

	const reload = async (): Promise<void> => {
		const [result] = await sfnUnwrap(getMyApiClientListSFn(), {
			error: "读取集成失败",
		});
		setRows((result ?? []) as ApiClientRow[]);
	};

	const create = async (): Promise<void> => {
		const values = await form.validateFields();
		const [result, err] = await sfnUnwrap(
			createMyApiClientSFn({ data: values }),
			{ error: "创建集成失败" },
		);
		if (err || !result) return;
		setCreated({
			clientId: result.clientId,
			clientSecret: result.clientSecret,
		});
		setOpen(false);
		form.resetFields();
		await reload();
	};

	const rotate = async (row: ApiClientRow): Promise<void> => {
		const [result, err] = await sfnUnwrap(
			rotateMyApiClientSecretSFn({ data: { id: row.id } }),
			{ error: "轮换密钥失败" },
		);
		if (err || !result) return;
		setRotated(result.clientSecret);
	};

	const reveal = async (row: ApiClientRow): Promise<void> => {
		const [result, err] = await sfnUnwrap(
			revealMyApiClientSecretSFn({ data: { id: row.id } }),
			{ error: "读取密钥失败" },
		);
		if (err || !result) return;
		setRevealed({ name: row.name, clientSecret: result.clientSecret });
	};

	const toggle = async (
		row: ApiClientRow,
		isEnabled: boolean,
	): Promise<void> => {
		const [, err] = await sfnUnwrap(
			updateMyApiClientSFn({ data: { id: row.id, isEnabled } }),
			{ error: "更新状态失败" },
		);
		if (err) return;
		await reload();
	};

	const remove = async (row: ApiClientRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			deleteMyApiClientSFn({ data: { id: row.id } }),
			{ error: "删除失败" },
		);
		if (err) return;
		message.success("已删除");
		await reload();
	};

	return (
		<PortalPage>
			<Space orientation="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<div>
						<Typography.Title level={4} className="!mb-0">
							集成
						</Typography.Title>
						<Typography.Text type="secondary" className="text-[12px]">
							创建用户令牌应用，第三方用 client_id / client_secret
							换取访问令牌，以你的身份调用开放 API（权限随你的角色实时生效）。
						</Typography.Text>
					</div>
					<Button
						type="primary"
						icon={<PlusOutlined />}
						onClick={() => setOpen(true)}
					>
						新建集成
					</Button>
				</div>

				<ProTable<ApiClientRow>
					rowKey="id"
					dataSource={rows}
					pagination={false}
					locale={{ emptyText: "暂无集成，点击右上角新建" }}
					columns={
						[
							{ title: "名称", dataIndex: "name", width: 220, ellipsis: true },
							{
								title: "client_id",
								dataIndex: "clientId",
								width: 260,
								ellipsis: true,
								copyable: true,
							},
							{
								title: "密钥前缀",
								dataIndex: "clientSecretPrefix",
								width: 160,
								ellipsis: true,
								render: (value: string) => (
									<span className="font-mono text-[12px]">{value}…</span>
								),
							},
							{
								title: "状态",
								dataIndex: "isEnabled",
								width: COLUMN_WIDTH.status,
								render: (value: boolean, row) => (
									<Switch
										size="small"
										checked={value}
										onChange={(checked) => void toggle(row, checked)}
									/>
								),
							},
							{
								title: "最近使用",
								dataIndex: "lastUsedAt",
								width: COLUMN_WIDTH.time,
								valueType: "dateTimeMinute",
								emptyText: "—",
							},
							{
								title: "操作",
								key: "actions",
								width: actionsWidth("查看", "轮换", "删除"),
								elastic: true,
								render: (_: unknown, row) => (
									<TableOperate>
										<TableOperate.Custom>
											<Button
												type="link"
												size="small"
												icon={<EyeOutlined />}
												onClick={() => void reveal(row)}
											>
												查看
											</Button>
										</TableOperate.Custom>
										<TableOperate.Custom>
											<Popconfirm
												title="轮换后旧密钥立即失效，确定继续？"
												onConfirm={() => void rotate(row)}
											>
												<Button
													type="link"
													size="small"
													icon={<SyncOutlined />}
												>
													轮换
												</Button>
											</Popconfirm>
										</TableOperate.Custom>
										<TableOperate.Delete
											recordName={row.name}
											onConfirm={() => remove(row)}
										/>
									</TableOperate>
								),
							},
						] as ProColumnType<ApiClientRow>[]
					}
				/>
			</Space>

			<Modal
				open={open}
				title="新建集成"
				onCancel={() => setOpen(false)}
				onOk={() => void create()}
				destroyOnHidden
			>
				<Form form={form} layout="vertical" requiredMark={false}>
					<Form.Item
						name="name"
						label="名称"
						rules={[{ required: true, message: "请输入名称" }]}
					>
						<Input maxLength={100} placeholder="如 我的自动化脚本" />
					</Form.Item>
					<Form.Item name="description" label="用途说明">
						<Input.TextArea maxLength={500} rows={2} placeholder="选填" />
					</Form.Item>
				</Form>
			</Modal>

			<Modal
				open={created !== null}
				title="集成已创建（密钥只显示一次）"
				onCancel={() => setCreated(null)}
				footer={
					<Button type="primary" onClick={() => setCreated(null)}>
						我已保存
					</Button>
				}
			>
				<Alert
					type="warning"
					showIcon
					message="请妥善保管 client_secret（列表中可随时「查看」，每次查看均记入审计）"
					className="!mb-3"
				/>
				<Space orientation="vertical" size={8} className="w-full">
					<div>
						<Typography.Text type="secondary">client_id</Typography.Text>
						<Input readOnly value={created?.clientId ?? ""} />
					</div>
					<div>
						<Typography.Text type="secondary">client_secret</Typography.Text>
						<Input readOnly value={created?.clientSecret ?? ""} />
					</div>
					<Typography.Text type="secondary" className="text-[12px]">
						{TOKEN_TTL_HINT}
					</Typography.Text>
					<Typography.Paragraph
						copyable={{
							text: tokenCurl(created?.clientId, created?.clientSecret),
						}}
						className="!mb-0 font-mono text-[12px]"
					>
						{tokenCurl(created?.clientId, created?.clientSecret)}
					</Typography.Paragraph>
				</Space>
			</Modal>

			<Modal
				open={rotated !== null}
				title="新密钥（只显示一次）"
				onCancel={() => setRotated(null)}
				footer={
					<Button type="primary" onClick={() => setRotated(null)}>
						我已保存
					</Button>
				}
			>
				<Alert
					type="warning"
					showIcon
					message="旧密钥已失效；已签发的访问令牌仍可用至过期"
					className="!mb-3"
				/>
				<Input readOnly value={rotated ?? ""} />
			</Modal>

			<Modal
				open={revealed !== null}
				title={`查看密钥：${revealed?.name ?? ""}`}
				onCancel={() => setRevealed(null)}
				onOk={() => setRevealed(null)}
				okText="我已保存"
				destroyOnHidden
			>
				<Alert
					type="warning"
					showIcon
					message="密钥等同于你的身份凭据，请勿在聊天、代码仓库或日志中明文传播"
					className="!mb-3"
				/>
				<Input
					readOnly
					value={revealed?.clientSecret ?? ""}
					addonAfter={
						<Typography.Link
							onClick={() => {
								if (revealed) void copyText(revealed.clientSecret);
							}}
						>
							复制
						</Typography.Link>
					}
				/>
			</Modal>
		</PortalPage>
	);
}

/** 复制到剪贴板（挂载环境无 API 时静默失败） */
async function copyText(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		message.success("已复制");
	} catch {
		message.warning("复制失败，请手动选择文本复制");
	}
}

/** 换取令牌的示例命令 */
function tokenCurl(clientId?: string, clientSecret?: string): string {
	return `curl -H "Authorization: Basic $(printf '%s' '${clientId ?? "<client_id>"}:${clientSecret ?? "<client_secret>"}' | base64)" \\\n  https://<你的域名>/api/oauth/token`;
}
