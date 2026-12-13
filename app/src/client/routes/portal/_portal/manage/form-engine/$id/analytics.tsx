/**
 * 表单统计：按声明的维度 / 指标分组聚合（数据范围与列表同一套）
 */
import { flattenFields } from "@fsdx/form-engine/schema";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button, Card, Empty, Select, Space, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import { getManageFormSFn } from "#/client/sfns/form-engine-manage.functions";
import { runManageAnalyticsSFn } from "#/client/sfns/form-engine-manage-data.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute(
	"/portal/_portal/manage/form-engine/$id/analytics",
)({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async ({ params }) => getManageFormSFn({ data: { id: params.id } }),
	component: ManageAnalyticsPage,
});

type Agg = "sum" | "avg" | "count" | "min" | "max";

interface Result {
	columns: Array<{ key: string; kind: "dimension" | "measure" }>;
	rows: Array<Record<string, unknown>>;
}

function ManageAnalyticsPage() {
	const { definition } = Route.useLoaderData();
	const fields = flattenFields(definition.schema.fields);
	const dimensionFields = fields.filter(
		(field) =>
			field.analytics?.asDimension &&
			field.type !== "subform" &&
			field.type !== "group",
	);
	const measureFields = fields.filter(
		(field) => field.analytics?.measure && field.type !== "subform",
	);
	const [dimension, setDimension] = useState<string | undefined>(
		dimensionFields[0]?.key,
	);
	const [measure, setMeasure] = useState<string | undefined>(
		measureFields[0]?.key,
	);
	const [agg, setAgg] = useState<Agg>(
		(measureFields[0]?.analytics?.measure as Agg) ?? "sum",
	);
	const [result, setResult] = useState<Result | null>(null);
	const [loading, setLoading] = useState(false);

	const run = async () => {
		setLoading(true);
		const [rows, err] = await sfnUnwrap(
			runManageAnalyticsSFn({
				data: {
					definitionId: definition.id,
					query: {
						groupBy: dimension ? [{ field: dimension }] : [],
						measures: measure
							? [{ field: measure, agg }]
							: [{ field: "id", agg: "count" }],
					},
				},
			}),
			{ error: "统计失败" },
		);
		setLoading(false);
		if (err || !rows) return;
		setResult(rows as Result);
	};

	const hasDimension = Boolean(dimension);
	const hasMeasure = Boolean(measure);
	if (!dimensionFields.length && !measureFields.length) {
		return (
			<PortalPage>
				<Empty description="该表单未声明统计维度或指标（请在字段属性中勾选 analytics）" />
			</PortalPage>
		);
	}

	return (
		<PortalPage>
			<div>
				<div className="mb-4 flex items-start justify-between gap-3">
					<div>
						<Typography.Title level={4} style={{ marginBottom: 4 }}>
							统计分析 · {definition.name}
						</Typography.Title>
						<Typography.Text type="secondary">
							子表单字段不参与聚合；结果叠加你的数据范围
						</Typography.Text>
					</div>
					<Link to="/portal/manage/form-engine">
						<Button>返回列表</Button>
					</Link>
				</div>

				<Card size="small" style={{ marginBottom: 12 }}>
					<Space size={12} wrap>
						<Space size={6}>
							<Typography.Text>维度</Typography.Text>
							<Select
								style={{ width: 200 }}
								allowClear
								placeholder="不分组（合计）"
								value={dimension}
								onChange={setDimension}
								options={dimensionFields.map((field) => ({
									value: field.key,
									label: field.label,
								}))}
							/>
						</Space>
						<Space size={6}>
							<Typography.Text>指标</Typography.Text>
							<Select
								style={{ width: 200 }}
								placeholder="默认计数"
								value={measure}
								onChange={(value) => {
									setMeasure(value);
									const configured = measureFields.find(
										(field) => field.key === value,
									)?.analytics?.measure as Agg | undefined;
									if (configured) setAgg(configured);
								}}
								options={measureFields.map((field) => ({
									value: field.key,
									label: field.label,
								}))}
							/>
							<Select
								style={{ width: 100 }}
								value={agg}
								onChange={setAgg}
								options={["sum", "avg", "count", "min", "max"].map((value) => ({
									value,
									label: value,
								}))}
							/>
						</Space>
						<Button type="primary" loading={loading} onClick={() => void run()}>
							生成统计
						</Button>
						{!hasDimension && !hasMeasure && (
							<Typography.Text type="secondary" style={{ fontSize: 12 }}>
								未选维度与指标时按记录数合计
							</Typography.Text>
						)}
					</Space>
				</Card>

				{result && (
					<Card size="small" title={`结果 · ${result.rows.length} 行`}>
						{result.rows.length === 0 ? (
							<Empty description="当前条件下没有数据" />
						) : (
							<ProTable
								budget={null}
								dataSource={result.rows}
								rowKey={(record) => JSON.stringify(record)}
								pagination={{ pageSize: 10 }}
								columns={result.columns.map((column) => ({
									title: column.key,
									dataIndex: column.key,
									key: column.key,
									width: 200,
									ellipsis: true,
									render: (value: unknown) =>
										value === null || value === undefined ? "—" : String(value),
								}))}
							/>
						)}
					</Card>
				)}
				{!result && (
					<Typography.Text type="secondary">
						选择维度与指标后点「生成统计」
					</Typography.Text>
				)}
			</div>
		</PortalPage>
	);
}
