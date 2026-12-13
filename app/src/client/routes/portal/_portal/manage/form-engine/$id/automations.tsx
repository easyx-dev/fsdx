/**
 * 表单自动化：触发器 + 条件 + 有序动作（通知 / webhook / 更新记录 / 指派 / 公式 / AI）
 *
 * 动作以 JSON 配置，保存前由服务端 zod 校验动作类型；运行时失败按动作隔离。
 */
import { message } from "@fsdx/ui-spa/antd-static";
import { type ProColumnType, ProTable, TableOperate } from "@fsdx/ui-spa/table";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
	Button,
	Form,
	Input,
	Modal,
	Select,
	Space,
	Switch,
	Tag,
	Typography,
} from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	deleteManageAutomationSFn,
	getManageFormSFn,
	listManageAutomationsSFn,
	saveManageAutomationSFn,
	setManageAutomationEnabledSFn,
} from "#/client/sfns/form-engine-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/automations",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) => {
		const [automations, form] = await Promise.all([
			listManageAutomationsSFn({ data: { id: params.id } }),
			getManageFormSFn({ data: { id: params.id } }),
		]);
		return { automations, definition: form.definition };
	},
	component: ManageAutomationsPage,
});

interface AutomationRow {
	id: string;
	name: string;
	trigger: "on_create" | "on_update" | "schedule" | "on_import";
	triggerFields: string[] | null;
	condition: string | null;
	cron: string | null;
	actions: Array<{ type: string; config: Record<string, unknown> }>;
	isEnabled: boolean;
}

const TRIGGER_LABELS: Record<AutomationRow["trigger"], string> = {
	on_create: "创建时",
	on_update: "字段变更",
	schedule: "定时",
	on_import: "导入后",
};

function ManageAutomationsPage() {
	const { automations, definition } = Route.useLoaderData();
	const [rows, setRows] = useState<AutomationRow[]>(
		automations as AutomationRow[],
	);
	const [open, setOpen] = useState(false);
	const [editing, setEditing] = useState<AutomationRow | null>(null);
	const [name, setName] = useState("");
	const [trigger, setTrigger] = useState<AutomationRow["trigger"]>("on_create");
	const [triggerFields, setTriggerFields] = useState("");
	const [condition, setCondition] = useState("");
	const [cron, setCron] = useState("");
	const [actionsText, setActionsText] = useState("[]");
	const [saving, setSaving] = useState(false);

	const reload = async () => {
		const [result, err] = await sfnUnwrap(
			listManageAutomationsSFn({ data: { id: definition.id } }),
			{ error: "读取自动化失败" },
		);
		if (!err && result) setRows(result as AutomationRow[]);
	};

	const openEdit = (row?: AutomationRow) => {
		setEditing(row ?? null);
		setName(row?.name ?? "");
		setTrigger(row?.trigger ?? "on_create");
		setTriggerFields((row?.triggerFields ?? []).join(","));
		setCondition(row?.condition ?? "");
		setCron(row?.cron ?? "");
		setActionsText(JSON.stringify(row?.actions ?? [], null, 2));
		setOpen(true);
	};

	const save = async () => {
		if (!name.trim()) {
			message.warning("请填写自动化名称");
			return;
		}
		let actions: AutomationRow["actions"];
		try {
			actions = JSON.parse(actionsText || "[]");
			if (!Array.isArray(actions)) throw new Error("动作必须是数组");
		} catch {
			message.error("动作配置不是合法 JSON 数组");
			return;
		}
		setSaving(true);
		const [, err] = await sfnUnwrap(
			saveManageAutomationSFn({
				data: {
					id: editing?.id,
					definitionId: definition.id,
					name: name.trim(),
					trigger,
					triggerFields: triggerFields
						? triggerFields
								.split(",")
								.map((field) => field.trim())
								.filter(Boolean)
						: undefined,
					condition: condition.trim() || undefined,
					cron: trigger === "schedule" ? cron.trim() || undefined : undefined,
					actions: actions as never,
				},
			}),
			{ error: "保存失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("自动化已保存");
		setOpen(false);
		await reload();
	};

	const toggle = async (row: AutomationRow) => {
		const [, err] = await sfnUnwrap(
			setManageAutomationEnabledSFn({
				data: { id: row.id, isEnabled: !row.isEnabled },
			}),
			{ error: "更新失败" },
		);
		if (err) return;
		await reload();
	};

	return (
		<PortalPage>
			<div>
				<div className="mb-4 flex items-start justify-between gap-3">
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							自动化 · {definition.name}
						</Typography.Title>
						<Typography.Text type="secondary">
							提交/导入/定时触发，按顺序执行；单个动作失败不影响后续动作
						</Typography.Text>
					</div>
					<div className="flex gap-2">
						<Link to="/portal/manage/form-engine">
							<Button>返回列表</Button>
						</Link>
						<Button type="primary" onClick={() => openEdit()}>
							新建自动化
						</Button>
					</div>
				</div>

				<ProTable
					dataSource={rows}
					rowKey="id"
					locale={{ emptyText: "暂无自动化" }}
					pagination={false}
					columns={
						[
							{
								title: "名称",
								dataIndex: "name",
								key: "name",
								width: 340,
								ellipsis: true,
							},
							{
								title: "触发",
								dataIndex: "trigger",
								key: "trigger",
								width: 120,
								render: (value: AutomationRow["trigger"]) => (
									<Tag>{TRIGGER_LABELS[value]}</Tag>
								),
							},
							{
								title: "动作",
								dataIndex: "actions",
								key: "actions",
								width: 100,
								render: (value: AutomationRow["actions"]) =>
									`${value.length} 个`,
							},
							{
								title: "启用",
								dataIndex: "isEnabled",
								key: "isEnabled",
								width: 100,
								render: (value: unknown, record: unknown) => (
									<Switch
										size="small"
										checked={Boolean(value)}
										onChange={() => void toggle(record as AutomationRow)}
										aria-label="启用自动化"
									/>
								),
							},
							{
								title: "操作",
								key: "rowActions",
								elastic: true,
								render: (_: unknown, record: unknown) => {
									const row = record as AutomationRow;
									return (
										<TableOperate>
											<TableOperate.Edit onClick={() => openEdit(row)} />
											<TableOperate.Delete
												recordName={row.name}
												onConfirm={async () => {
													const [, err] = await sfnUnwrap(
														deleteManageAutomationSFn({ data: { id: row.id } }),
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
						] as ProColumnType<AutomationRow>[]
					}
				/>

				<Modal
					open={open}
					title={editing ? "编辑自动化" : "新建自动化"}
					width={760}
					onCancel={() => setOpen(false)}
					onOk={() => void save()}
					confirmLoading={saving}
					destroyOnHidden
				>
					<Form layout="vertical" requiredMark={false}>
						<Form.Item label="名称">
							<Input
								value={name}
								onChange={(event) => setName(event.target.value)}
								placeholder="自动化名称"
							/>
						</Form.Item>
						<Space size={12} wrap>
							<Form.Item label="触发方式">
								<Select
									style={{ width: 160 }}
									value={trigger}
									onChange={setTrigger}
									options={Object.entries(TRIGGER_LABELS).map(
										([value, label]) => ({
											value,
											label,
										}),
									)}
								/>
							</Form.Item>
							{trigger === "on_update" && (
								<Form.Item label="监听字段（逗号分隔）">
									<Input
										style={{ width: 260 }}
										value={triggerFields}
										onChange={(event) => setTriggerFields(event.target.value)}
									/>
								</Form.Item>
							)}
							{trigger === "schedule" && (
								<Form.Item label="cron 表达式">
									<Input
										style={{ width: 200 }}
										value={cron}
										onChange={(event) => setCron(event.target.value)}
										placeholder="0 9 * * 1"
									/>
								</Form.Item>
							)}
						</Space>
						<Form.Item label="执行条件（表达式，可选）">
							<Input
								value={condition}
								onChange={(event) => setCondition(event.target.value)}
								placeholder="例如 amount > 1000"
							/>
						</Form.Item>
						<Form.Item label="动作（JSON 数组，按顺序执行）">
							<Input.TextArea
								rows={10}
								value={actionsText}
								onChange={(event) => setActionsText(event.target.value)}
								style={{ fontFamily: "monospace", fontSize: 12 }}
							/>
						</Form.Item>
						<Typography.Text type="secondary" style={{ fontSize: 12 }}>
							示例：[
							{`{"type":"notify","config":{"userIds":["..."],"title":"新记录"}}`}
							]
						</Typography.Text>
					</Form>
				</Modal>
			</div>
		</PortalPage>
	);
}
