/**
 * 审批主体绑定：表单定义 / 新闻 / 自定义类型 → 流程模板
 *
 * 表单场景 subjectId 是「表单定义 id」；留空表示该类型的默认流程。
 */

import { MinusCircleOutlined, PlusOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import {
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
	Select,
	Space,
	Tag,
	Typography,
} from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	deleteApprovalBindingSFn,
	listApprovalBindingsSFn,
	listApprovalFlowsSFn,
	upsertApprovalBindingSFn,
} from "#/client/sfns/approval-manage.functions";
import { listPortalFormsSFn } from "#/client/sfns/form-engine-portal.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute(
	"/portal/_portal/manage/approval/bindings",
)({
	validateSearch: (search: Record<string, unknown>) => ({
		flowId: typeof search.flowId === "string" ? search.flowId : undefined,
		subjectType:
			typeof search.subjectType === "string" ? search.subjectType : undefined,
		subjectId:
			typeof search.subjectId === "string" ? search.subjectId : undefined,
	}),
	loader: async () => {
		const [bindings, flows, forms] = await Promise.all([
			listApprovalBindingsSFn({ data: {} }),
			listApprovalFlowsSFn({ data: {} }),
			listPortalFormsSFn({ data: {} }),
		]);
		return {
			bindings,
			flows: flows.map((flow) => ({
				id: flow.id,
				name: flow.name,
				isPublished: flow.isPublished,
			})),
			forms,
		};
	},
	component: ApprovalBindingsPage,
});

type BindingRow = Awaited<ReturnType<typeof listApprovalBindingsSFn>>[number];

function ApprovalBindingsPage() {
	const initial = Route.useLoaderData();
	const search = Route.useSearch();
	const [rows, setRows] = useState<BindingRow[]>(initial.bindings);
	const [open, setOpen] = useState(false);
	const [form] = Form.useForm<{
		subjectType: string;
		subjectId?: string;
		kind: "flow" | "none";
		flowId?: string;
	}>();
	const [subjectType, setSubjectType] = useState("form_instance");
	const [kind, setKind] = useState<"flow" | "none">("flow");

	const reload = async (): Promise<void> => {
		const [result] = await sfnUnwrap(listApprovalBindingsSFn({ data: {} }), {
			error: "读取绑定失败",
		});
		setRows(result ?? []);
	};

	const submit = async (): Promise<void> => {
		const values = await form.validateFields();
		const [, err] = await sfnUnwrap(
			upsertApprovalBindingSFn({
				data: {
					subjectType: values.subjectType,
					subjectId: values.subjectId?.trim() || null,
					kind: values.kind,
					flowId: values.kind === "none" ? undefined : values.flowId,
					isEnabled: true,
				},
			}),
			{ error: "保存绑定失败" },
		);
		if (err) return;
		message.success("绑定已保存");
		setOpen(false);
		form.resetFields();
		await reload();
	};

	const remove = async (row: BindingRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			deleteApprovalBindingSFn({ data: { id: row.id } }),
			{ error: "解绑失败" },
		);
		if (err) return;
		message.success("已解绑");
		await reload();
	};

	const filtered = rows.filter(
		(row) =>
			(!search.flowId || row.flowId === search.flowId) &&
			(!search.subjectType || row.subjectType === search.subjectType) &&
			(!search.subjectId || row.subjectId === search.subjectId),
	);

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<div>
						<Typography.Title level={4} className="!mb-0">
							审批绑定
						</Typography.Title>
						<Typography.Text type="secondary" className="text-[12px]">
							同一主体类型 + 主体 id 只能有一条绑定；主体 id
							留空表示该类型的默认流程。
						</Typography.Text>
					</div>
					<Button
						type="primary"
						icon={<PlusOutlined />}
						onClick={() => {
							form.setFieldsValue({
								flowId: search.flowId,
								subjectType: search.subjectType ?? "form_instance",
								subjectId: search.subjectId,
							});
							setSubjectType(search.subjectType ?? "form_instance");
							setOpen(true);
						}}
					>
						新增绑定
					</Button>
				</div>

				{filtered.length === 0 ? (
					<Alert
						type="info"
						showIcon
						message="还没有绑定"
						description="绑定后，主体提交时才会自动发起审批；未绑定的表单提交仍按无审批处理。"
					/>
				) : (
					<ProTable<BindingRow>
						rowKey="id"
						dataSource={filtered}
						pagination={false}
						columns={
							[
								{
									title: "主体类型",
									dataIndex: "subjectType",
									width: 160,
									render: (value: string) => <Tag>{value}</Tag>,
								},
								{
									title: "主体",
									dataIndex: "subjectId",
									width: 320,
									ellipsis: true,
									render: (value: string | null) =>
										value ? (
											<span className="font-mono text-[12px]">{value}</span>
										) : (
											<Tag color="blue">默认流程</Tag>
										),
								},
								{
									title: "流程",
									dataIndex: "flowName",
									width: 240,
									ellipsis: true,
									render: (_: unknown, row) =>
										row.kind === "none" ? (
											<Tag>关闭审批</Tag>
										) : (
											<Space size={4}>
												{row.flowName}
												{row.isPublished ? null : (
													<Tag color="warning">未发布</Tag>
												)}
											</Space>
										),
								},
								{
									title: "启用",
									dataIndex: "isEnabled",
									width: COLUMN_WIDTH.status,
									render: (value: boolean) => (
										<Tag color={value ? "success" : "default"}>
											{value ? "启用" : "停用"}
										</Tag>
									),
								},
								{
									title: "更新时间",
									dataIndex: "updatedAt",
									width: COLUMN_WIDTH.time,
									valueType: "dateTimeMinute",
									elastic: true,
								},
								{
									title: "操作",
									key: "actions",
									width: 110,
									render: (_: unknown, row) => (
										<TableOperate>
											<TableOperate.Custom>
												<Button
													type="link"
													size="small"
													icon={<MinusCircleOutlined />}
													onClick={() => void remove(row)}
												>
													解绑
												</Button>
											</TableOperate.Custom>
										</TableOperate>
									),
								},
							] as ProColumnType<BindingRow>[]
						}
					/>
				)}
			</Space>

			<Modal
				open={open}
				title="新增绑定"
				onCancel={() => setOpen(false)}
				onOk={() => void submit()}
				destroyOnHidden
			>
				<Form form={form} layout="vertical" requiredMark={false}>
					<Form.Item
						name="subjectType"
						label="主体类型"
						rules={[{ required: true, message: "请选择主体类型" }]}
					>
						<Select
							options={[
								{ value: "form_instance", label: "表单实例（form_instance）" },
								{ value: "news", label: "新闻（news）" },
								{ value: "external", label: "外部系统（external）" },
							]}
							onChange={setSubjectType}
						/>
					</Form.Item>
					<Form.Item
						name="subjectId"
						label={
							subjectType === "form_instance" ? "表单" : "主体 id（留空=默认）"
						}
					>
						{subjectType === "form_instance" ? (
							<Select
								allowClear
								showSearch
								optionFilterProp="label"
								placeholder="选择已发布表单"
								options={initial.forms.map((item) => ({
									value: item.id,
									label: item.name,
								}))}
							/>
						) : (
							<Input placeholder="业务主体 id；留空表示该类型默认流程" />
						)}
					</Form.Item>
					<Form.Item
						name="kind"
						label="审批方式"
						initialValue="flow"
						rules={[{ required: true, message: "请选择审批方式" }]}
					>
						<Select
							onChange={setKind}
							options={[
								{ value: "flow", label: "走审批流程" },
								{
									value: "none",
									label: "关闭审批（不再回落该类型的默认流程）",
								},
							]}
						/>
					</Form.Item>
					<Form.Item
						name="flowId"
						label="流程模板"
						rules={
							kind === "flow"
								? [{ required: true, message: "请选择流程" }]
								: undefined
						}
					>
						<Select
							disabled={kind === "none"}
							options={initial.flows.map((flow) => ({
								value: flow.id,
								label: flow.isPublished ? flow.name : `${flow.name}（未发布）`,
							}))}
						/>
					</Form.Item>
				</Form>
				<Alert
					type="info"
					showIcon
					message="流程必须已发布才会生效；未发布的绑定不会启动审批。"
				/>
			</Modal>
		</PortalPage>
	);
}
