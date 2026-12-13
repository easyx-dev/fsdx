/**
 * 打印模板：列表 + HTML 排版编辑器（字段占位符）+ 预览
 *
 * 打印由浏览器完成，模板内容是后端无关的节点 JSON；新增/编辑保存到该表单定义。
 */
import {
	PrintTemplateEditor,
	readTemplateHtml,
} from "@fsdx/form-engine/designer";
import type { PrintNode } from "@fsdx/form-engine/schema";
import { message } from "@fsdx/ui-spa/antd-static";
import { type ProColumnType, ProTable, TableOperate } from "@fsdx/ui-spa/table";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button, Form, Input, Modal, Switch, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	deleteManagePrintTemplateSFn,
	getManageFormSFn,
	listManagePrintTemplatesSFn,
	saveManagePrintTemplateSFn,
} from "#/client/sfns/form-engine-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/print-templates",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) => {
		const [templates, form] = await Promise.all([
			listManagePrintTemplatesSFn({ data: { id: params.id } }),
			getManageFormSFn({ data: { id: params.id } }),
		]);
		return { templates, definition: form.definition };
	},
	component: ManagePrintTemplatesPage,
});

interface TemplateRow {
	id: string;
	name: string;
	paperSize: string;
	margin: string;
	isDefault: boolean;
	content: PrintNode;
}

function ManagePrintTemplatesPage() {
	const { templates, definition } = Route.useLoaderData();
	const [rows, setRows] = useState<TemplateRow[]>(templates as TemplateRow[]);
	const [open, setOpen] = useState(false);
	const [editing, setEditing] = useState<TemplateRow | null>(null);
	const [name, setName] = useState("");
	const [paperSize, setPaperSize] = useState("A4");
	const [margin, setMargin] = useState("15mm");
	const [isDefault, setIsDefault] = useState(false);
	const [content, setContent] = useState<PrintNode>({ type: "doc" });
	const [saving, setSaving] = useState(false);

	const reload = async () => {
		const [result, err] = await sfnUnwrap(
			listManagePrintTemplatesSFn({ data: { id: definition.id } }),
			{ error: "读取模板失败" },
		);
		if (!err && result) setRows(result as TemplateRow[]);
	};

	const openEdit = (row?: TemplateRow) => {
		setEditing(row ?? null);
		setName(row?.name ?? "");
		setPaperSize(row?.paperSize ?? "A4");
		setMargin(row?.margin ?? "15mm");
		setIsDefault(row?.isDefault ?? false);
		setContent(row?.content ?? { type: "doc" });
		setOpen(true);
	};

	const save = async () => {
		if (!name.trim()) {
			message.warning("请填写模板名称");
			return;
		}
		setSaving(true);
		const [, err] = await sfnUnwrap(
			saveManagePrintTemplateSFn({
				data: {
					id: editing?.id,
					definitionId: definition.id,
					name: name.trim(),
					paperSize,
					margin,
					isDefault,
					content: content as never,
				},
			}),
			{ error: "保存失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("模板已保存");
		setOpen(false);
		await reload();
	};

	return (
		<PortalPage>
			<div>
				<div className="mb-4 flex items-start justify-between gap-3">
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							打印模板 · {definition.name}
						</Typography.Title>
						<Typography.Text type="secondary">
							模板中的 <Typography.Text code>{"{{字段key}}"}</Typography.Text>{" "}
							会替换为记录值
						</Typography.Text>
					</div>
					<div className="flex gap-2">
						<Link to="/portal/manage/form-engine">
							<Button>返回列表</Button>
						</Link>
						<Button type="primary" onClick={() => openEdit()}>
							新建模板
						</Button>
					</div>
				</div>

				<ProTable
					dataSource={rows}
					rowKey="id"
					locale={{ emptyText: "暂无模板" }}
					pagination={false}
					columns={
						[
							{
								title: "模板名称",
								dataIndex: "name",
								key: "name",
								width: 300,
								ellipsis: true,
							},
							{
								title: "纸张",
								dataIndex: "paperSize",
								key: "paperSize",
								width: 90,
							},
							{
								title: "页边距",
								dataIndex: "margin",
								key: "margin",
								width: 110,
							},
							{
								title: "默认",
								dataIndex: "isDefault",
								key: "isDefault",
								width: 90,
								render: (value: boolean) => (value ? "是" : "—"),
							},
							{
								title: "操作",
								key: "actions",
								elastic: true,
								render: (_: unknown, record: unknown) => {
									const row = record as TemplateRow;
									return (
										<TableOperate>
											<TableOperate.Edit onClick={() => openEdit(row)} />
											<TableOperate.Delete
												recordName={row.name}
												onConfirm={async () => {
													const [, err] = await sfnUnwrap(
														deleteManagePrintTemplateSFn({
															data: { id: row.id },
														}),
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
						] as ProColumnType<TemplateRow>[]
					}
				/>

				<Modal
					open={open}
					title={editing ? "编辑打印模板" : "新建打印模板"}
					onCancel={() => setOpen(false)}
					onOk={() => void save()}
					confirmLoading={saving}
					width={860}
					destroyOnHidden
				>
					<Form layout="vertical" requiredMark={false}>
						<Form.Item label="模板名称">
							<Input
								value={name}
								onChange={(event) => setName(event.target.value)}
								placeholder="例如 报销单（默认）"
							/>
						</Form.Item>
						<div className="flex flex-wrap gap-3">
							<Form.Item label="纸张">
								<Input
									style={{ width: 100 }}
									value={paperSize}
									onChange={(event) => setPaperSize(event.target.value)}
								/>
							</Form.Item>
							<Form.Item label="页边距">
								<Input
									style={{ width: 120 }}
									value={margin}
									onChange={(event) => setMargin(event.target.value)}
								/>
							</Form.Item>
							<Form.Item label="设为默认">
								<Switch checked={isDefault} onChange={setIsDefault} />
							</Form.Item>
						</div>
					</Form>
					<PrintTemplateEditor
						schema={definition.schema}
						content={content}
						onChange={setContent}
					/>
					{content.type === "doc" && readTemplateHtml(content) === "" && (
						<Typography.Text type="secondary" style={{ fontSize: 12 }}>
							提示：可直接用 HTML 自由排版，插入 {"{{字段key}}"} 占位
						</Typography.Text>
					)}
				</Modal>
			</div>
		</PortalPage>
	);
}
