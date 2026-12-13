/**
 * 门户报表：仪表盘运行（快照/实时）+ 数据集只读查询
 *
 * 只读视角：不提供数据集、组件、仪表盘的增删改（配置属于运维能力）。
 * 数据范围由服务端按客户端角色逐表单叠加，页面只消费结果。
 */

import { InboxOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import {
	Button,
	Card,
	Empty,
	Select,
	Space,
	Statistic,
	Tag,
	Typography,
} from "antd";
import { useState } from "react";
import { AnalyticsChartBase } from "#/client/components/admin/analytics";
import { PortalPage, usePortalTheme } from "#/client/components/portal";
import {
	listPortalReportsSFn,
	previewPortalDatasetSFn,
	runPortalDashboardSFn,
} from "#/client/sfns/report-portal.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute("/portal/_portal/reports/")({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async () => listPortalReportsSFn(),
	component: PortalReportsPage,
});

interface ReportOption {
	code: string;
	name: string;
	description?: string | null;
}

interface WidgetColumn {
	key: string;
	kind: "dimension" | "measure";
}

interface WidgetResult {
	widgetId: string;
	name: string;
	type: string;
	datasetCode: string;
	span: number;
	payload: {
		columns: WidgetColumn[];
		rows: Array<Record<string, unknown>>;
	};
}

function PortalReportsPage() {
	const { dashboards, datasets } = Route.useLoaderData() as {
		dashboards: ReportOption[];
		datasets: ReportOption[];
	};
	const { isDark } = usePortalTheme();
	const [boardCode, setBoardCode] = useState<string | undefined>(
		dashboards[0]?.code,
	);
	const [widgets, setWidgets] = useState<WidgetResult[] | null>(null);
	const [boardLoading, setBoardLoading] = useState(false);
	const [datasetCode, setDatasetCode] = useState<string | undefined>(
		datasets[0]?.code,
	);
	const [rows, setRows] = useState<Array<Record<string, unknown>> | null>(null);
	const [previewing, setPreviewing] = useState(false);

	const loadBoard = async () => {
		if (!boardCode) return;
		setBoardLoading(true);
		const [result, err] = await sfnUnwrap(
			// 门户读实时口径：快照是运维侧全局物化，叠加不了客户端数据范围
			runPortalDashboardSFn({ data: { code: boardCode } }),
			{ error: "读取仪表盘失败" },
		);
		setBoardLoading(false);
		if (err || !result) return;
		setWidgets(result as WidgetResult[]);
	};

	const previewDataset = async () => {
		if (!datasetCode) return;
		setPreviewing(true);
		const [result, err] = await sfnUnwrap(
			previewPortalDatasetSFn({ data: { code: datasetCode, limit: 50 } }),
			{ error: "查询数据集失败" },
		);
		setPreviewing(false);
		if (err || !result) {
			message.error("查询数据集失败");
			return;
		}
		setRows(result as Array<Record<string, unknown>>);
	};

	return (
		<Space orientation="vertical" size={16} style={{ width: "100%" }}>
			<div>
				<Typography.Title level={4} style={{ marginBottom: 4 }}>
					报表
				</Typography.Title>
				<Typography.Text type="secondary">
					查看已配置的仪表盘与数据集；数据范围按你的角色自动限定
				</Typography.Text>
			</div>

			<Card
				size="small"
				title="仪表盘"
				extra={
					<Space>
						<Select
							style={{ width: 220 }}
							placeholder="选择仪表盘"
							value={boardCode}
							onChange={(value) => {
								setBoardCode(value);
								setWidgets(null);
							}}
							options={dashboards.map((row) => ({
								value: row.code,
								label: `${row.name}（${row.code}）`,
							}))}
						/>
						<Button
							type="primary"
							loading={boardLoading}
							disabled={!boardCode}
							onClick={() => void loadBoard()}
						>
							加载
						</Button>
					</Space>
				}
			>
				{!widgets ? (
					<Empty description="选择仪表盘后点击「加载」；结果按你的数据范围实时计算" />
				) : widgets.length === 0 ? (
					<Empty description="该仪表盘暂无可用组件" />
				) : (
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "repeat(24, 1fr)",
							gap: 12,
						}}
					>
						{widgets.map((widget) => (
							<Card
								key={widget.widgetId}
								size="small"
								style={{ gridColumn: `span ${widget.span}` }}
								title={widget.name}
								extra={<Tag>{widget.datasetCode}</Tag>}
							>
								<WidgetBody widget={widget} isDark={isDark} />
							</Card>
						))}
					</div>
				)}
			</Card>

			<Card
				size="small"
				title="数据集查询"
				extra={
					<Space>
						<Select
							style={{ width: 260 }}
							placeholder="选择数据集"
							value={datasetCode}
							onChange={(value) => {
								setDatasetCode(value);
								setRows(null);
							}}
							options={datasets.map((row) => ({
								value: row.code,
								label: `${row.name}（${row.code}）`,
							}))}
						/>
						<Button
							icon={<InboxOutlined />}
							loading={previewing}
							disabled={!datasetCode}
							onClick={() => void previewDataset()}
						>
							预览前 50 行
						</Button>
					</Space>
				}
			>
				{!rows ? (
					<Empty description="选择数据集并预览，结果已按你的数据范围过滤" />
				) : rows.length === 0 ? (
					<Empty description="当前范围内没有数据" />
				) : (
					<ProTable
						budget={null}
						size="small"
						pagination={{ pageSize: 10 }}
						dataSource={rows}
						rowKey={(record) => JSON.stringify(record)}
						columns={Object.keys(rows[0] ?? {}).map((key) => ({
							title: key,
							dataIndex: key,
							key,
							width: 180,
							ellipsis: true,
							render: (value: unknown) =>
								value === null || value === undefined ? "—" : String(value),
						}))}
					/>
				)}
			</Card>
		</Space>
	);
}

/** 单个组件的展示体：指标卡 / 图表 / 表格 */
function WidgetBody({
	widget,
	isDark,
}: {
	widget: WidgetResult;
	isDark: boolean;
}) {
	const dimension = widget.payload.columns.find(
		(column) => column.kind === "dimension",
	);
	const measure = widget.payload.columns.find(
		(column) => column.kind === "measure",
	);

	if (widget.type === "metric") {
		return (
			<Statistic
				value={Number(widget.payload.rows[0]?.[measure?.key ?? ""] ?? 0)}
				precision={2}
			/>
		);
	}

	if (
		widget.type === "line" ||
		widget.type === "bar" ||
		widget.type === "pie"
	) {
		if (!dimension || !measure) {
			return (
				<Typography.Text type="secondary">组件缺少维度或指标</Typography.Text>
			);
		}
		return (
			<AnalyticsChartBase
				kind={widget.type === "line" ? "line" : "column"}
				height={220}
				isDark={isDark}
				config={{
					data: widget.payload.rows.map((row) => ({
						label: String(row[dimension.key] ?? "—"),
						value: Number(row[measure.key] ?? 0),
					})),
					xField: "label",
					yField: "value",
				}}
			/>
		);
	}

	return (
		<PortalPage>
			<ProTable
				budget={null}
				size="small"
				pagination={{ pageSize: 5 }}
				dataSource={widget.payload.rows}
				rowKey={(record) => JSON.stringify(record)}
				columns={widget.payload.columns.map((column) => ({
					title: column.key,
					dataIndex: column.key,
					key: column.key,
					width: 160,
					ellipsis: true,
					render: (value: unknown) =>
						value === null || value === undefined ? "—" : String(value),
				}))}
			/>
		</PortalPage>
	);
}
