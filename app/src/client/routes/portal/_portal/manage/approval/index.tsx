/**
 * 审批模板列表：新建（含空白流程）、发布状态、编排与绑定入口
 */

import { PlusOutlined } from "@ant-design/icons";
import { createEmptyFlow } from "@fsdx/approval/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import {
	actionsWidth,
	COLUMN_WIDTH,
	type ProColumnType,
	ProTable,
	TableOperate,
} from "@fsdx/ui-spa/table";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	Button,
	Form,
	Input,
	Modal,
	Select,
	Space,
	Tag,
	Tooltip,
	Typography,
} from "antd";
import { useMemo, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	createApprovalFlowSFn,
	deleteApprovalFlowSFn,
	listApprovalFlowsSFn,
	publishApprovalFlowSFn,
	unpublishApprovalFlowSFn,
} from "#/client/sfns/approval-manage.functions";
import { getPortalPermissionsSFn } from "#/client/sfns/client-auth.functions";
import {
	CLIENT_PERMISSIONS,
	hasClientPermission,
} from "#/permissions/client-permissions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/_portal/manage/approval/")({
	loader: async () => {
		const [flows, permissions] = await Promise.all([
			listApprovalFlowsSFn({ data: {} }),
			getPortalPermissionsSFn(),
		]);
		return { flows, permissions: permissions ?? [] };
	},
	component: ApprovalFlowsPage,
});

/** 行类型直接取自 SFn，避免本地重声明与服务端视图漂移 */
type FlowRow = Awaited<ReturnType<typeof listApprovalFlowsSFn>>[number];

type StatusFilter = "all" | "published" | "unpublished" | "draft";

const SUBJECT_TYPE_LABELS: Record<string, string> = {
	"*": "不限主体",
	form_instance: "表单实例",
	news: "新闻",
	external: "外部系统",
};

function subjectLabel(type: string): string {
	return SUBJECT_TYPE_LABELS[type] ?? type;
}

function ApprovalFlowsPage() {
	const initial = Route.useLoaderData();
	const navigate = useNavigate();
	const [rows, setRows] = useState<FlowRow[]>(initial.flows);
	// 审批实例是全局运维视图（服务端要求 approval:admin），入口按同一权限码门控
	const canViewInstances = hasClientPermission(
		initial.permissions,
		CLIENT_PERMISSIONS.APPROVAL_ADMIN,
	);
	const [createOpen, setCreateOpen] = useState(false);
	const [keyword, setKeyword] = useState("");
	const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
	const [subjectFilter, setSubjectFilter] = useState("all");
	const [form] = Form.useForm<{
		code: string;
		name: string;
		subjectType?: string;
	}>();

	const reload = async (): Promise<void> => {
		const [result] = await sfnUnwrap(listApprovalFlowsSFn({ data: {} }), {
			error: "读取审批流程失败",
		});
		setRows((result ?? []) as FlowRow[]);
	};

	const create = async (): Promise<void> => {
		const values = await form.validateFields();
		const [result, err] = await sfnUnwrap(
			createApprovalFlowSFn({
				data: {
					code: values.code,
					name: values.name,
					subjectType: values.subjectType || "*",
					config: JSON.parse(JSON.stringify(createEmptyFlow())) as never,
				},
			}),
			{ error: "创建失败" },
		);
		if (err || !result) return;
		message.success("已创建草稿");
		setCreateOpen(false);
		form.resetFields();
		await navigate({
			to: "/portal/manage/approval/$id/design",
			params: { id: result.id },
		});
	};

	const publish = async (row: FlowRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			publishApprovalFlowSFn({ data: { id: row.id } }),
			{ error: "发布失败" },
		);
		if (err) return;
		message.success("已发布");
		await reload();
	};

	const unpublish = async (row: FlowRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			unpublishApprovalFlowSFn({ data: { id: row.id } }),
			{ error: "下架失败" },
		);
		if (err) return;
		message.success("已下架");
		await reload();
	};

	const remove = async (row: FlowRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			deleteApprovalFlowSFn({ data: { id: row.id } }),
			{ error: "删除失败" },
		);
		if (err) return;
		message.success("已删除");
		await reload();
	};

	const subjectOptions = useMemo(() => {
		const types = [...new Set(rows.map((row) => row.subjectType))];
		return types.map((type) => ({
			value: type,
			label: subjectLabel(type),
		}));
	}, [rows]);

	const filteredRows = useMemo(() => {
		const text = keyword.trim().toLowerCase();
		return rows.filter((row) => {
			if (
				text &&
				!`${row.name} ${row.code} ${row.subjectType}`
					.toLowerCase()
					.includes(text)
			) {
				return false;
			}
			if (statusFilter === "published" && !row.isPublished) return false;
			if (statusFilter === "unpublished" && row.isPublished) return false;
			if (statusFilter === "draft" && !row.draft) return false;
			if (subjectFilter !== "all" && row.subjectType !== subjectFilter) {
				return false;
			}
			return true;
		});
	}, [rows, keyword, statusFilter, subjectFilter]);

	const resetFilters = () => {
		setKeyword("");
		setStatusFilter("all");
		setSubjectFilter("all");
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<div>
						<Typography.Title level={4} className="!mb-0">
							审批流程
						</Typography.Title>
						<Typography.Text type="secondary" className="text-[12px]">
							流程模板可被表单、新闻等主体复用；发布后新版不影响在途单据。
						</Typography.Text>
					</div>
					<Space size={8}>
						<Button
							onClick={() =>
								void navigate({ to: "/portal/manage/approval/comments" })
							}
						>
							意见模板
						</Button>
						<Button
							onClick={() =>
								void navigate({ to: "/portal/manage/approval/chains" })
							}
						>
							跨表单编排
						</Button>
						<Button
							onClick={() =>
								void navigate({ to: "/portal/manage/approval/calendar" })
							}
						>
							工作日历
						</Button>
						<Tooltip
							title={canViewInstances ? undefined : "无『审批实例』权限"}
						>
							<Button
								disabled={!canViewInstances}
								onClick={() =>
									void navigate({ to: "/portal/manage/approval/instances" })
								}
							>
								审批实例
							</Button>
						</Tooltip>
						<Button
							type="primary"
							icon={<PlusOutlined />}
							onClick={() => setCreateOpen(true)}
						>
							新建流程
						</Button>
					</Space>
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<Input.Search
						allowClear
						placeholder="搜索名称 / 编码 / 主体类型"
						value={keyword}
						onChange={(event) => setKeyword(event.target.value)}
						style={{ width: 260 }}
					/>
					<Select<StatusFilter>
						value={statusFilter}
						onChange={setStatusFilter}
						style={{ width: 130 }}
						options={[
							{ value: "all", label: "全部状态" },
							{ value: "published", label: "已发布" },
							{ value: "unpublished", label: "未发布" },
							{ value: "draft", label: "有草稿" },
						]}
					/>
					<Select
						value={subjectFilter}
						onChange={setSubjectFilter}
						style={{ width: 150 }}
						options={[{ value: "all", label: "全部主体" }, ...subjectOptions]}
					/>
					<Button onClick={resetFilters}>重置</Button>
					<Typography.Text type="secondary" className="text-[12px]">
						共 {filteredRows.length} / {rows.length} 个流程
					</Typography.Text>
				</div>

				<ProTable<FlowRow>
					rowKey="id"
					dataSource={filteredRows}
					pagination={false}
					columns={
						[
							{
								title: "名称",
								dataIndex: "name",
								width: 240,
								ellipsis: true,
								sorter: (a, b) => a.name.localeCompare(b.name, "zh-CN"),
								render: (_: unknown, record) => (
									<Space size={6}>
										<span>{record.name}</span>
										<Typography.Text type="secondary" className="text-[12px]">
											{record.code}
										</Typography.Text>
									</Space>
								),
							},
							{
								title: "适用主体",
								dataIndex: "subjectType",
								width: 150,
								ellipsis: true,
								sorter: (a, b) =>
									subjectLabel(a.subjectType).localeCompare(
										subjectLabel(b.subjectType),
										"zh-CN",
									),
								render: (value: string) => <Tag>{subjectLabel(value)}</Tag>,
							},
							{
								title: "状态",
								key: "status",
								width: 180,
								sorter: (a, b) => Number(a.isPublished) - Number(b.isPublished),
								render: (_: unknown, record) => (
									<Space size={4}>
										<Tag color={record.isPublished ? "success" : "default"}>
											{record.isPublished
												? `已发布 v${record.version}`
												: "未发布"}
										</Tag>
										{record.draft ? <Tag color="warning">有草稿</Tag> : null}
									</Space>
								),
							},
							{
								title: "绑定 / 在途",
								key: "usage",
								width: 120,
								sorter: (a, b) =>
									a.bindingCount +
									a.runningCount -
									(b.bindingCount + b.runningCount),
								render: (_: unknown, record) =>
									`${record.bindingCount} / ${record.runningCount}`,
							},
							{
								title: "更新时间",
								dataIndex: "updatedAt",
								width: COLUMN_WIDTH.time,
								valueType: "dateTimeMinute",
								elastic: true,
								defaultSortOrder: "descend",
								sorter: (a, b) =>
									new Date(a.updatedAt).getTime() -
									new Date(b.updatedAt).getTime(),
							},
							{
								title: "操作",
								key: "actions",
								width: actionsWidth("编排", "发布", "更多", "删除"),
								render: (_: unknown, record) => (
									<TableOperate>
										<TableOperate.Link
											to="/portal/manage/approval/$id/design"
											params={{ id: record.id }}
										>
											编排
										</TableOperate.Link>
										<TableOperate.Custom>
											<Button
												type="link"
												size="small"
												disabled={record.isPublished}
												title={record.isPublished ? "已发布" : undefined}
												onClick={() => void publish(record)}
											>
												发布
											</Button>
										</TableOperate.Custom>
										<TableOperate.More
											items={[
												{
													key: "unpublish",
													label: "下架",
													disabled: !record.isPublished,
													onClick: () => void unpublish(record),
												},
												{
													key: "bindings",
													label: "绑定主体",
													onClick: () =>
														void navigate({
															to: "/portal/manage/approval/bindings",
															search: {
																flowId: record.id,
																subjectType: undefined,
																subjectId: undefined,
															},
														}),
												},
											]}
										/>
										<TableOperate.Delete
											recordName={record.name}
											onConfirm={() => remove(record)}
										/>
									</TableOperate>
								),
							},
						] as ProColumnType<FlowRow>[]
					}
				/>
			</Space>

			<Modal
				open={createOpen}
				title="新建审批流程"
				onCancel={() => setCreateOpen(false)}
				onOk={() => void create()}
				destroyOnHidden
			>
				<Form form={form} layout="vertical" requiredMark={false}>
					<Form.Item
						name="name"
						label="名称"
						rules={[{ required: true, message: "请输入名称" }]}
					>
						<Input maxLength={100} />
					</Form.Item>
					<Form.Item
						name="code"
						label="编码"
						rules={[
							{ required: true, message: "请输入编码" },
							{
								pattern: /^[a-z0-9][a-z0-9_-]*$/,
								message: "只能用小写字母、数字、下划线与短横线",
							},
						]}
					>
						<Input maxLength={64} placeholder="如 leave-approval" />
					</Form.Item>
					<Form.Item name="subjectType" label="主体类型">
						<Input placeholder="留空表示不限（*）；form_instance / news / external" />
					</Form.Item>
				</Form>
			</Modal>
		</PortalPage>
	);
}
