/**
 * 表单管理列表：定义元数据、发布/下架、发布草稿与各配置页入口
 *
 * 需要客户端权限 `form-engine:manage`（服务端 guard 校验；导航入口按权限显示）。
 */
import { DeploymentUnitOutlined, PlusOutlined } from "@ant-design/icons";
import { createBlankFormSchema } from "@fsdx/form-engine/designer";
import { message } from "@fsdx/ui-spa/antd-static";
import { COLUMN_WIDTH, ProTable, TableOperate } from "@fsdx/ui-spa/table";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	Button,
	Form,
	Input,
	Modal,
	Space,
	Switch,
	Tag,
	Typography,
} from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	createManageFormSFn,
	deleteManageFormSFn,
	listManageFormsSFn,
	publishManageFormSFn,
	unpublishManageFormSFn,
	updateManageFormSFn,
} from "#/client/sfns/form-engine-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { VersionSwitchModal } from "./-mods/VersionSwitchModal";

export const Route = createFileRoute("/portal/_portal/manage/form-engine/")({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async () => listManageFormsSFn({ data: { page: 1, pageSize: 100 } }),
	component: ManageFormsPage,
});

interface ManageFormRow {
	id: string;
	code: string;
	name: string;
	description: string | null;
	version: number;
	isPublished: boolean;
	hasDraft: boolean;
	draftBaseVersion: number | null;
	draftUpdatedAt: string | Date | null;
	updatedAt: string | Date;
}

function ManageFormsPage() {
	const initial = Route.useLoaderData() as {
		records: ManageFormRow[];
		total: number;
	};
	const navigate = useNavigate();
	const [rows, setRows] = useState<ManageFormRow[]>(initial.records);
	const [createOpen, setCreateOpen] = useState(false);
	const [editing, setEditing] = useState<ManageFormRow | null>(null);
	const [versionOpen, setVersionOpen] = useState(false);
	const [versionOf, setVersionOf] = useState<ManageFormRow | null>(null);
	const [saving, setSaving] = useState(false);
	const [createForm] = Form.useForm<{
		code: string;
		name: string;
		description?: string;
	}>();

	const reload = async () => {
		const [result, err] = await sfnUnwrap(
			listManageFormsSFn({ data: { page: 1, pageSize: 100 } }),
			{ error: "读取表单失败" },
		);
		if (!err && result) setRows(result.records as ManageFormRow[]);
	};

	const openVersions = (row: ManageFormRow) => {
		setVersionOf(row);
		setVersionOpen(true);
	};

	const handleCreate = async () => {
		const values = await createForm.validateFields();
		setSaving(true);
		const schema = createBlankFormSchema(values.name);
		const [, err] = await sfnUnwrap(
			createManageFormSFn({
				data: { ...values, schema },
			}),
			{ error: "创建失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("表单已创建");
		setCreateOpen(false);
		createForm.resetFields();
		await reload();
	};

	const handleUpdate = async () => {
		if (!editing) return;
		setSaving(true);
		const [, err] = await sfnUnwrap(
			updateManageFormSFn({
				data: {
					id: editing.id,
					name: editing.name,
					description: editing.description,
				},
			}),
			{ error: "保存失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("已保存");
		setEditing(null);
		await reload();
	};

	const togglePublish = async (row: ManageFormRow) => {
		if (row.isPublished) {
			const [, err] = await sfnUnwrap(
				unpublishManageFormSFn({ data: { id: row.id } }),
				{ error: "下线失败" },
			);
			if (err) return;
			message.success("已下线");
			await reload();
			return;
		}
		const [record, err] = await sfnUnwrap(
			publishManageFormSFn({ data: { id: row.id } }),
			{ error: "发布失败" },
		);
		if (err) return;
		message.success(`已发布 v${record?.version ?? ""}`);
		await reload();
	};

	const publishDraft = async (row: ManageFormRow) => {
		const [record, err] = await sfnUnwrap(
			publishManageFormSFn({ data: { id: row.id } }),
			{ error: "发布草稿失败" },
		);
		if (err) return;
		message.success(`已发布 v${record?.version ?? ""}`);
		await reload();
	};

	type ManagePath =
		| "permissions"
		| "print-templates"
		| "automations"
		| "approvals"
		| "import"
		| "analytics";
	const go = (row: ManageFormRow, path: ManagePath) => {
		const params = { id: row.id };
		switch (path) {
			case "permissions":
				void navigate({
					to: "/portal/manage/form-engine/$id/permissions",
					params,
				});
				return;
			case "print-templates":
				void navigate({
					to: "/portal/manage/form-engine/$id/print-templates",
					params,
				});
				return;
			case "automations":
				void navigate({
					to: "/portal/manage/form-engine/$id/automations",
					params,
				});
				return;
			case "approvals":
				void navigate({
					to: "/portal/manage/approval/bindings",
					search: {
						flowId: undefined,
						subjectType: "form_instance",
						subjectId: row.id,
					},
				});
				return;
			case "import":
				void navigate({ to: "/portal/manage/form-engine/$id/import", params });
				return;
			case "analytics":
				void navigate({
					to: "/portal/manage/form-engine/$id/analytics",
					params,
				});
		}
	};

	const columns = [
		{
			title: "表单名称",
			dataIndex: "name",
			key: "name",
			width: 340,
			ellipsis: true,
		},
		{
			title: "编码",
			dataIndex: "code",
			key: "code",
			width: COLUMN_WIDTH.id,
			ellipsis: true,
			render: (code: string) => <Typography.Text code>{code}</Typography.Text>,
		},
		{
			title: "版本",
			dataIndex: "version",
			key: "version",
			width: 140,
			render: (version: number, record: ManageFormRow) => (
				<Space size={4} wrap>
					<Tag style={{ marginInlineEnd: 0 }}>
						{version > 0 ? `v${version}` : "未发布"}
					</Tag>
					{record.hasDraft && (
						<Tag color="orange" style={{ marginInlineEnd: 0 }}>
							草稿
						</Tag>
					)}
				</Space>
			),
		},
		{
			title: "状态",
			dataIndex: "isPublished",
			key: "isPublished",
			width: COLUMN_WIDTH.status,
			render: (published: boolean, record: ManageFormRow) => (
				<Switch
					size="small"
					checked={published}
					onChange={() => void togglePublish(record)}
					aria-label="发布状态"
				/>
			),
		},
		{
			title: "更新时间",
			dataIndex: "updatedAt",
			key: "updatedAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute" as const,
		},
		{
			title: "操作",
			key: "actions",
			elastic: true,
			render: (_: unknown, record: unknown) => {
				const row = record as ManageFormRow;
				return (
					<TableOperate>
						<TableOperate.Link
							to="/portal/manage/form-engine/$id/design"
							params={{ id: row.id }}
							icon={<DeploymentUnitOutlined />}
						>
							设计
						</TableOperate.Link>
						<TableOperate.Link
							to="/portal/manage/form-engine/$id/data"
							params={{ id: row.id }}
						>
							数据
						</TableOperate.Link>
						<TableOperate.More
							items={[
								{
									key: "permissions",
									label: "字段与数据权限",
									onClick: () => go(row, "permissions"),
								},
								{
									key: "print",
									label: "打印模板",
									onClick: () => go(row, "print-templates"),
								},
								{
									key: "automations",
									label: "自动化",
									onClick: () => go(row, "automations"),
								},
								{
									key: "approvals",
									label: "审批流程",
									onClick: () => go(row, "approvals"),
								},
								{
									key: "import",
									label: "导入数据",
									onClick: () => go(row, "import"),
								},
								{
									key: "analytics",
									label: "统计分析",
									onClick: () => go(row, "analytics"),
								},
								...(row.hasDraft
									? [
											{
												key: "publish-draft",
												label: "发布草稿",
												onClick: () => void publishDraft(row),
											},
										]
									: []),
								{
									key: "versions",
									label: "版本切换",
									onClick: () => openVersions(row),
								},
								{
									key: "edit",
									label: "编辑信息",
									onClick: () => setEditing(row),
								},
							]}
						/>
						<TableOperate.Delete
							recordName={row.name}
							onConfirm={async () => {
								const [, err] = await sfnUnwrap(
									deleteManageFormSFn({ data: { id: row.id } }),
									{ error: "删除失败" },
								);
								if (err) return;
								message.success("已删除");
								await reload();
							}}
						/>
					</TableOperate>
				);
			},
		},
	];

	return (
		<PortalPage>
			<div>
				<div className="mb-4 flex items-start justify-between gap-3">
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							表单管理
						</Typography.Title>
						<Typography.Text type="secondary">
							创建与设计表单、配置权限/自动化/打印模板，并管理历史数据
						</Typography.Text>
					</div>
					<Button
						type="primary"
						icon={<PlusOutlined />}
						onClick={() => setCreateOpen(true)}
					>
						新建表单
					</Button>
				</div>

				<ProTable
					dataSource={rows}
					columns={columns}
					rowKey="id"
					locale={{ emptyText: "暂无表单" }}
					pagination={{ pageSize: 20, showSizeChanger: false }}
				/>

				<Modal
					open={createOpen}
					title="新建表单"
					confirmLoading={saving}
					onCancel={() => setCreateOpen(false)}
					onOk={() => void handleCreate()}
					destroyOnHidden
				>
					<Form form={createForm} layout="vertical" requiredMark={false}>
						<Form.Item
							label="表单编码"
							name="code"
							rules={[
								{ required: true, message: "请输入表单编码" },
								{
									pattern: /^[a-z][a-z0-9_]{1,63}$/,
									message: "小写字母开头，仅小写字母/数字/下划线",
								},
							]}
						>
							<Input placeholder="例如 travel_expense" />
						</Form.Item>
						<Form.Item
							label="表单名称"
							name="name"
							rules={[{ required: true, message: "请输入表单名称" }]}
						>
							<Input placeholder="例如 差旅报销单" />
						</Form.Item>
						<Form.Item label="说明" name="description">
							<Input.TextArea rows={2} placeholder="用途简述（可选）" />
						</Form.Item>
					</Form>
				</Modal>

				<Modal
					open={Boolean(editing)}
					title="编辑表单信息"
					confirmLoading={saving}
					onCancel={() => setEditing(null)}
					onOk={() => void handleUpdate()}
					destroyOnHidden
				>
					{editing && (
						<Form layout="vertical" requiredMark={false}>
							<Form.Item label="表单名称">
								<Input
									value={editing.name}
									onChange={(event) =>
										setEditing({ ...editing, name: event.target.value })
									}
								/>
							</Form.Item>
							<Form.Item label="说明">
								<Input.TextArea
									rows={2}
									value={editing.description ?? ""}
									onChange={(event) =>
										setEditing({ ...editing, description: event.target.value })
									}
								/>
							</Form.Item>
						</Form>
					)}
				</Modal>

				<VersionSwitchModal
					open={versionOpen}
					definitionId={versionOf?.id ?? ""}
					definitionName={versionOf?.name ?? ""}
					currentVersion={versionOf?.version ?? 0}
					onClose={() => {
						setVersionOpen(false);
						setVersionOf(null);
					}}
					onSwitched={() => void reload()}
				/>
			</div>
		</PortalPage>
	);
}
