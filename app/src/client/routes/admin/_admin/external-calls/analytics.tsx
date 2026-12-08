/**
 * 外部调用分析页：KPI + 趋势 + 维度排行 + 错误归因 + 延迟分位
 *
 * 关注三类问题：整体健康度（成功率 / P95）、哪类调用在退化（维度趋势）、
 * 失败集中在什么原因上（归因排行，可一键下钻到列表页）。
 */
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button, Card, Col, DatePicker, Row, Select, Spin } from "antd";
import type { Dayjs } from "dayjs";
import dayjs from "dayjs";
import { useCallback, useEffect, useState } from "react";
import { AdminPageContent } from "#/client/components/admin";
import {
	AnalyticsChart,
	AnalyticsKpiCards,
	type AnalyticsKpiItem,
	AnalyticsRanking,
	type AnalyticsRankingItem,
} from "#/client/components/admin/analytics";
import { errorKindMeta } from "#/constants/external-call-meta";
import type { ExternalCallAnalyticsResult } from "#/services/external-call/external-call.analytics";
import { callSfn } from "#/utils/sfn-error";
import {
	getExternalCallAnalyticsSFn,
	getExternalCallFilterOptionsSFn,
} from "./-mods/external-calls.functions";

/** 分析维度 */
type GroupBy = "system" | "operation" | "errorKind";

/** 维度下拉 */
const GROUP_BY_OPTIONS = [
	{ value: "system", label: "按外部系统" },
	{ value: "operation", label: "按操作码" },
	{ value: "errorKind", label: "按错误归因" },
];

/** 粒度下拉 */
const GRANULARITY_OPTIONS = [
	{ value: "hour", label: "按小时" },
	{ value: "day", label: "按天" },
	{ value: "week", label: "按周" },
];

export const Route = createFileRoute("/admin/_admin/external-calls/analytics")({
	component: ExternalCallAnalyticsPage,
	loader: async () => getExternalCallFilterOptionsSFn(),
});

function ExternalCallAnalyticsPage() {
	const initial = Route.useLoaderData();
	const navigate = useNavigate();
	const [range, setRange] = useState<[Dayjs, Dayjs]>(() => [
		dayjs().subtract(6, "day").startOf("day"),
		dayjs().endOf("day"),
	]);
	const [granularity, setGranularity] = useState<"hour" | "day" | "week">(
		"day",
	);
	const [groupBy, setGroupBy] = useState<GroupBy>("system");
	const [system, setSystem] = useState<string | undefined>(undefined);
	const [data, setData] = useState<ExternalCallAnalyticsResult | null>(null);
	const [loading, setLoading] = useState(false);

	/** 拉取分析数据（筛选变化即重查） */
	const fetchData = useCallback(async () => {
		setLoading(true);
		const result = await callSfn(
			getExternalCallAnalyticsSFn({
				data: {
					startTime: range[0].toISOString(),
					endTime: range[1].toISOString(),
					granularity,
					groupBy,
					system,
				},
			}),
			{ error: "加载分析数据失败" },
		).catch(() => null);
		setLoading(false);
		if (result) setData(result as ExternalCallAnalyticsResult);
	}, [range, granularity, groupBy, system]);

	useEffect(() => {
		void fetchData();
	}, [fetchData]);

	const kpiItems: AnalyticsKpiItem[] = [
		{ title: "调用总量", value: data?.totalCalls ?? 0 },
		{
			title: "失败率",
			value: data ? Math.round(data.failureRate * 1000) / 10 : 0,
			suffix: "%",
			hint: `${data?.failedCalls ?? 0} 次失败`,
		},
		{ title: "成功 P95 耗时", value: data?.p95DurationMs ?? 0, suffix: "ms" },
		{ title: "重试次数", value: data?.retryAttempts ?? 0 },
		{ title: "已终结", value: data?.deadCalls ?? 0 },
	];

	const groupRanking: AnalyticsRankingItem[] = (data?.groupRanking ?? []).map(
		(row) => ({ name: row.name, count: row.count, ratio: row.ratio }),
	);
	const errorRanking: AnalyticsRankingItem[] = (data?.errorRanking ?? []).map(
		(row) => ({
			name: row.name,
			count: row.count,
			ratio: row.ratio,
			tag: { text: errorKindMeta(row.name)?.label ?? row.name },
		}),
	);

	return (
		<AdminPageContent
			title="外部调用分析"
			description="按外部系统与操作码看调用量、失败率与延迟分位；跨度上限 92 天"
			extra={
				<Button onClick={() => void navigate({ to: "/admin/external-calls" })}>
					返回调用列表
				</Button>
			}
		>
			<Card size="small" style={{ marginBottom: 16 }}>
				<div className="flex flex-wrap items-center gap-3">
					<DatePicker.RangePicker
						showTime
						value={range}
						onChange={(value) => {
							if (value?.[0] && value[1]) {
								setRange([value[0], value[1]]);
							}
						}}
					/>
					<Select
						value={granularity}
						options={GRANULARITY_OPTIONS}
						onChange={setGranularity}
						style={{ width: 120 }}
					/>
					<Select
						value={groupBy}
						options={GROUP_BY_OPTIONS}
						onChange={setGroupBy}
						style={{ width: 160 }}
					/>
					<Select
						allowClear
						value={system}
						placeholder="全部外部系统"
						options={initial.targets.map((row) => ({
							value: row.code,
							label: `${row.name}（${row.code}）`,
						}))}
						onChange={(value) => setSystem(value ?? undefined)}
						style={{ width: 240 }}
					/>
				</div>
			</Card>

			<Spin spinning={loading}>
				<div style={{ marginBottom: 16 }}>
					<AnalyticsKpiCards items={kpiItems} columns={5} />
				</div>

				<Row gutter={16} style={{ marginBottom: 16 }}>
					<Col span={24}>
						<Card size="small" title={`调用趋势（${groupBy}）`}>
							<AnalyticsChart
								kind="line"
								height={280}
								config={{
									data: data?.timeSeries ?? [],
									xField: "date",
									yField: "value",
									seriesField: "series",
									legend: { position: "top" },
									axis: { x: { title: false }, y: { title: false } },
								}}
							/>
						</Card>
					</Col>
				</Row>

				<Row gutter={16}>
					<Col span={12}>
						<Card size="small" title="维度排行">
							<AnalyticsRanking
								items={groupRanking}
								nameTitle={groupBy === "system" ? "外部系统" : "操作码"}
								countTitle="调用次数"
								emptyText="暂无调用"
							/>
						</Card>
					</Col>
					<Col span={12}>
						<Card
							size="small"
							title="错误归因"
							extra={
								<Button
									type="link"
									size="small"
									disabled={!errorRanking.length}
									onClick={() =>
										void navigate({
											to: "/admin/external-calls",
											search: undefined,
										})
									}
								>
									去列表排查
								</Button>
							}
						>
							<AnalyticsRanking
								items={errorRanking}
								nameTitle="归因"
								countTitle="次数"
								emptyText="没有失败调用"
							/>
						</Card>
					</Col>
				</Row>

				<Row gutter={16} style={{ marginTop: 16 }}>
					<Col span={24}>
						<Card size="small" title="各外部系统延迟分位（成功调用）">
							<AnalyticsRanking
								items={(data?.latencyBySystem ?? []).map((row) => ({
									name: `${row.system}（P50 ${row.p50} / P95 ${row.p95} / P99 ${row.p99} ms）`,
									count: row.samples,
									ratio: undefined,
								}))}
								nameTitle="外部系统"
								countTitle="样本数"
								emptyText="暂无成功调用"
							/>
						</Card>
					</Col>
				</Row>
			</Spin>
		</AdminPageContent>
	);
}
