/**
 * 应用令牌（app-only）：不绑定用户、等价系统管理员，用于第三方系统接管全局数据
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
import { AdminListPage, useAdminAuth } from "#/client/components/admin";
import {
	createAppApiClientSFn,
	deleteAppApiClientSFn,
	getAppApiClientListSFn,
	revealAppApiClientSecretSFn,
	rotateAppApiClientSecretSFn,
	updateAppApiClientSFn,
} from "#/client/sfns/api-client.functions";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/admin/_admin/integrations")({
	loader: async () => getAppApiClientListSFn(),
	component: AppApiClientsPage,
});

/** 列表行（不含完整密钥） */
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

function AppApiClientsPage() {
	const initial = Route.useLoaderData() as ApiClientRow[];
	const { hasPermission } = useAdminAuth();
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

	const canManage = hasPermission(ADMIN_PERMISSIONS.API_CLIENT_MANAGE);

	const reload = async (): Promise<void> => {
		const [result] = await sfnUnwrap(getAppApiClientListSFn(), {
			error: "读取应用令牌失败",
		});
		setRows((result ?? []) as ApiClientRow[]);
	};

	const create = async (): Promise<void> => {
		const values = await form.validateFields();
		const [result, err] = await sfnUnwrap(
			createAppApiClientSFn({ data: values }),
			{ error: "创建应用令牌失败" },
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
			rotateAppApiClientSecretSFn({ data: { id: row.id } }),
			{ error: "轮换密钥失败" },
		);
		if (err || !result) return;
		setRotated(result.clientSecret);
	};

	const reveal = async (row: ApiClientRow): Promise<void> => {
		const [result, err] = await sfnUnwrap(
			revealAppApiClientSecretSFn({ data: { id: row.id } }),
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
			updateAppApiClientSFn({ data: { id: row.id, isEnabled } }),
			{ error: "更新状态失败" },
		);
		if (err) return;
		await reload();
	};

	const remove = async (row: ApiClientRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			deleteAppApiClientSFn({ data: { id: row.id } }),
			{ error: "删除失败" },
		);
		if (err) return;
		message.success("已删除");
		await reload();
	};

	return (
		<AdminListPage
			title="应用令牌"
			description="不绑定用户的应用级令牌，权限等价系统管理员：可访问与操作全局数据（/api/app/**）。用户令牌由门户「集成」自助创建"
			extra={
				<Button
					type="primary"
					icon={<PlusOutlined />}
					disabled={!canManage}
					title={canManage ? undefined : "无『应用令牌管理』权限"}
					onClick={() => setOpen(true)}
				>
					新建应用令牌
				</Button>
			}
		>
			<ProTable<ApiClientRow>
				rowKey="id"
				dataSource={rows}
				pagination={false}
				locale={{ emptyText: "暂无应用令牌" }}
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
									disabled={!canManage}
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
											disabled={!canManage}
											onClick={() => void reveal(row)}
										>
											查看
										</Button>
									</TableOperate.Custom>
									<TableOperate.Custom>
										<Popconfirm
											title="轮换后旧密钥立即失效，确定继续？"
											onConfirm={() => void rotate(row)}
											disabled={!canManage}
										>
											<Button
												type="link"
												size="small"
												icon={<SyncOutlined />}
												disabled={!canManage}
											>
												轮换
											</Button>
										</Popconfirm>
									</TableOperate.Custom>
									<TableOperate.Delete
										recordName={row.name}
										disabled={!canManage}
										disabledReason="无『应用令牌管理』权限"
										onConfirm={() => remove(row)}
									/>
								</TableOperate>
							),
						},
					] as ProColumnType<ApiClientRow>[]
				}
			/>

			<Modal
				open={open}
				title="新建应用令牌"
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
						<Input maxLength={100} placeholder="如 合同系统对接" />
					</Form.Item>
					<Form.Item name="description" label="用途说明">
						<Input.TextArea maxLength={500} rows={2} placeholder="选填" />
					</Form.Item>
				</Form>
			</Modal>

			<Modal
				open={created !== null}
				title="应用令牌已创建（密钥只显示一次）"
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
					message="该令牌等价系统管理员，请妥善保管；密钥可在列表中随时「查看」（每次查看均记入审计）"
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
					type="error"
					showIcon
					message="应用令牌等价系统管理员，密钥泄露即全量数据暴露；每次查看都记入审计"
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
		</AdminListPage>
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
