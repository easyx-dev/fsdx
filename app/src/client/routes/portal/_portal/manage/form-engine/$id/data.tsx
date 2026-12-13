/**
 * 表单数据管理：筛选/列表/代填/导出/打印/删除/命名视图
 *
 * 与服务端同一份查询 AST 与数据范围；hidden 字段不出列、不导出、不进打印。
 */

import { PrinterOutlined } from "@ant-design/icons";
import {
	buildFormDataColumns,
	buildQueryFilters,
	type FilterValues,
	FormSchemaRenderer,
	mergeFiltersIntoQuery,
	QueryFilterBar,
} from "@fsdx/form-engine/antd";
import type { FormQuery, JsonValue } from "@fsdx/form-engine/schema";
import { downloadFile, toCsv } from "@fsdx/lib/export";
import { message } from "@fsdx/ui-spa/antd-static";
import { COLUMN_WIDTH, ProTable, TableOperate } from "@fsdx/ui-spa/table";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import {
	Button,
	Drawer,
	Input,
	Modal,
	Popconfirm,
	Select,
	Space,
	Switch,
	Typography,
} from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { getPortalFormRuntime } from "#/client/runtime/form-engine-runtime";
import {
	deleteManageDataViewSFn,
	deleteManageInstanceSFn,
	exportManageInstancesSFn,
	getManageDataInitSFn,
	listManageInstancesSFn,
	renderManagePrintSFn,
	saveManageDataViewSFn,
	submitManageInstanceSFn,
} from "#/client/sfns/form-engine-manage-data.functions";
import { openPrintWindow } from "#/utils/print-window";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/data",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) =>
		getManageDataInitSFn({ data: { id: params.id } }),
	component: ManageDataPage,
});

interface InstanceRow {
	id: string;
	data: Record<string, unknown>;
	submittedAt: Date | string | null;
	[key: string]: unknown;
}

interface ViewRow {
	id: string;
	name: string;
	viewType: "table" | "kanban" | "calendar" | "gallery";
	query: FormQuery;
	isDefault: boolean;
}

function ManageDataPage() {
	const {
		definition,
		blankData,
		fieldAccess,
		views: initViews,
	} = Route.useLoaderData();
	const router = useRouter();
	const [rows, setRows] = useState<InstanceRow[]>([]);
	const [total, setTotal] = useState(0);
	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState(20);
	const [loading, setLoading] = useState(false);
	const [filters, setFilters] = useState<FilterValues>({});
	const [viewQuery, setViewQuery] = useState<FormQuery | undefined>();
	const [views, setViews] = useState<ViewRow[]>(initViews as ViewRow[]);
	const [activeViewId, setActiveViewId] = useState<string | undefined>();
	const [saveViewOpen, setSaveViewOpen] = useState(false);
	const [viewName, setViewName] = useState("");
	const [viewIsDefault, setViewIsDefault] = useState(false);
	const [createOpen, setCreateOpen] = useState(false);
	const [values, setValues] = useState<Record<string, JsonValue>>(
		blankData as Record<string, JsonValue>,
	);
	const [submitting, setSubmitting] = useState(false);

	const schema = definition.schema;
	const currentQuery = useMemo<FormQuery>(
		() =>
			mergeFiltersIntoQuery(
				{
					...(viewQuery ?? {}),
					page,
					pageSize,
					sort: viewQuery?.sort ?? [{ field: "createdAt", direction: "desc" }],
				},
				buildQueryFilters(filters, schema.fields),
			),
		[filters, page, pageSize, schema.fields, viewQuery],
	);

	const load = useCallback(async () => {
		setLoading(true);
		const [result, err] = await sfnUnwrap(
			listManageInstancesSFn({
				data: { definitionId: definition.id, query: currentQuery },
			}),
			{ error: "读取数据失败" },
		);
		setLoading(false);
		if (err || !result) return;
		setRows(
			(
				result.records as Array<InstanceRow & { data: Record<string, unknown> }>
			).map((record) => ({ ...record, ...record.data })),
		);
		setTotal(result.total);
	}, [definition.id, currentQuery]);

	useEffect(() => {
		void load();
	}, [load]);

	const handlePrint = async (instanceId: string) => {
		const [result, err] = await sfnUnwrap(
			renderManagePrintSFn({ data: { instanceId } }),
			{ error: "生成打印内容失败" },
		);
		if (err || !result) return;
		if (!openPrintWindow(result.html)) {
			message.error("浏览器拦截了新窗口，请允许弹窗后重试");
		}
	};

	const handleExport = async () => {
		const [result, err] = await sfnUnwrap(
			exportManageInstancesSFn({
				data: { definitionId: definition.id, query: currentQuery },
			}),
			{ error: "导出失败" },
		);
		if (err || !result) return;
		const hidden = new Set(result.hiddenFields);
		const columnsForCsv = schema.fields
			.filter(
				(field) =>
					field.type !== "subform" &&
					field.type !== "group" &&
					field.type !== "divider" &&
					!hidden.has(field.key),
			)
			.map((field) => ({ key: field.key, title: field.label }));
		const flatRows = (
			result.records as Array<{ data: Record<string, unknown> }>
		).map((row) => row.data);
		downloadFile(
			toCsv(flatRows, columnsForCsv),
			`${definition.code}-${new Date().toISOString().slice(0, 10)}.csv`,
			"text/csv;charset=utf-8",
		);
		message.success(`已导出 ${flatRows.length} 条`);
	};

	const handleSubmit = async () => {
		setSubmitting(true);
		const [, err] = await sfnUnwrap(
			submitManageInstanceSFn({
				data: {
					definitionId: definition.id,
					data: values,
					status: "submitted",
				},
			}),
			{ error: "提交失败" },
		);
		setSubmitting(false);
		if (err) return;
		message.success("已提交");
		setCreateOpen(false);
		setValues(blankData as Record<string, JsonValue>);
		await load();
	};

	const handleDeleteView = async (viewId: string) => {
		const [, err] = await sfnUnwrap(
			deleteManageDataViewSFn({ data: { id: viewId } }),
			{ error: "删除视图失败" },
		);
		if (err) return;
		setViews((prev) => prev.filter((view) => view.id !== viewId));
		setActiveViewId(undefined);
		setViewQuery(undefined);
		message.success("视图已删除");
	};

	// 操作列不声明宽度（吸收余宽），动态字段列一律定宽
	const dataColumns = buildFormDataColumns(schema, { fieldAccess }).map(
		(column) => ({ ...column, elastic: false }),
	);
	const columns = [
		...dataColumns,
		{
			title: "提交时间",
			dataIndex: "submittedAt",
			key: "submittedAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute" as const,
			emptyText: "—",
		},
		{
			title: "操作",
			key: "actions",
			elastic: true,
			render: (_: unknown, record: unknown) => {
				const row = record as InstanceRow;
				return (
					<TableOperate>
						<TableOperate.Link
							to="/portal/instances/$id"
							params={{ id: row.id }}
						>
							详情
						</TableOperate.Link>
						<TableOperate.More
							items={[
								{
									key: "print",
									label: "打印",
									icon: <PrinterOutlined />,
									onClick: () => void handlePrint(row.id),
								},
							]}
						/>
						<TableOperate.Delete
							recordName="这条数据"
							onConfirm={async () => {
								const [, err] = await sfnUnwrap(
									deleteManageInstanceSFn({ data: { id: row.id } }),
									{ error: "删除失败" },
								);
								if (err) return;
								message.success("已删除");
								await load();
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
							数据管理 · {definition.name}
						</Typography.Title>
						<Typography.Text type="secondary">
							与列表/导出/打印同一份查询条件；数据范围按你的角色生效
						</Typography.Text>
					</div>
					<Space>
						<Link to="/portal/manage/form-engine">
							<Button>返回列表</Button>
						</Link>
						<Button onClick={() => setCreateOpen(true)}>代填一条</Button>
						<Button type="primary" onClick={() => void handleExport()}>
							导出 CSV
						</Button>
					</Space>
				</div>

				<Space size={8} style={{ marginBottom: 8 }}>
					<Typography.Text style={{ fontSize: 12 }}>命名视图</Typography.Text>
					<Select
						allowClear
						style={{ width: 220 }}
						placeholder="选择已保存的视图"
						value={activeViewId}
						onChange={(value) => {
							setActiveViewId(value);
							const view = views.find((item) => item.id === value);
							if (!view) {
								setViewQuery(undefined);
								return;
							}
							setViewQuery(view.query);
							setFilters({});
							setPage(1);
						}}
						options={views.map((view) => ({
							value: view.id,
							label: `${view.name}${view.isDefault ? "（默认）" : ""}`,
						}))}
					/>
					{activeViewId && (
						<Popconfirm
							title="删除该命名视图？"
							onConfirm={() => void handleDeleteView(activeViewId)}
						>
							<Button danger size="small">
								删除视图
							</Button>
						</Popconfirm>
					)}
					<Button size="small" onClick={() => setSaveViewOpen(true)}>
						保存为视图
					</Button>
				</Space>

				<QueryFilterBar
					schema={schema}
					values={filters}
					onValuesChange={(next) => {
						setFilters(next);
						setPage(1);
					}}
					fieldAccess={fieldAccess}
				/>

				<ProTable
					budget={null}
					dataSource={rows}
					columns={columns}
					rowKey="id"
					loading={loading}
					locale={{ emptyText: "暂无数据" }}
					pagination={{
						current: page,
						pageSize,
						total,
						showSizeChanger: true,
						onChange: (nextPage, nextSize) => {
							setPage(nextPage);
							setPageSize(nextSize);
						},
					}}
				/>

				<Drawer
					open={createOpen}
					onClose={() => setCreateOpen(false)}
					size={720}
					title="代填表单数据"
					extra={
						<Space>
							<Button onClick={() => setCreateOpen(false)}>取消</Button>
							<Button
								type="primary"
								loading={submitting}
								onClick={() => void handleSubmit()}
							>
								提交
							</Button>
						</Space>
					}
				>
					<FormSchemaRenderer
						schema={schema}
						values={values}
						onChange={(next) => setValues(next as Record<string, JsonValue>)}
						context={{ runtime: getPortalFormRuntime(), fieldAccess }}
					/>
				</Drawer>

				<Modal
					open={saveViewOpen}
					title="保存为命名视图"
					onCancel={() => setSaveViewOpen(false)}
					onOk={async () => {
						if (!viewName.trim()) {
							message.warning("请填写视图名称");
							return;
						}
						const [, err] = await sfnUnwrap(
							saveManageDataViewSFn({
								data: {
									definitionId: definition.id,
									name: viewName.trim(),
									viewType: "table",
									query: currentQuery,
									isDefault: viewIsDefault,
								},
							}),
							{ error: "保存视图失败" },
						);
						if (err) return;
						message.success("视图已保存");
						setSaveViewOpen(false);
						setViewName("");
						await router.invalidate();
					}}
					destroyOnHidden
				>
					<Space orientation="vertical" size={10} style={{ width: "100%" }}>
						<Input
							placeholder="视图名称，例如 本月大额"
							value={viewName}
							onChange={(event) => setViewName(event.target.value)}
						/>
						<Space size={6}>
							<Typography.Text style={{ fontSize: 12 }}>
								设为默认视图
							</Typography.Text>
							<Switch checked={viewIsDefault} onChange={setViewIsDefault} />
						</Space>
					</Space>
				</Modal>
			</div>
		</PortalPage>
	);
}
