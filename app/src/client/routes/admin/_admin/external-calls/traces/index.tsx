/**
 * 调用链列表页：一次业务动作一行，进详情看瀑布
 */
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DatePicker, Input, Select } from "antd";
import type { Dayjs } from "dayjs";
import { useCallback, useState } from "react";
import {
	AdminFilterItem,
	AdminFilters,
	AdminListPage,
} from "#/client/components/admin";
import { TRACE_STATUS_META } from "#/constants/external-call-meta";
import type { ExternalTraceRecord } from "#/services/external-call/external-call.server";
import { useListQuery } from "#/utils/use-list-query";
import { externalTraceColumns } from "../-mods/external-call.columns";
import {
	getExternalCallFilterOptionsSFn,
	getExternalTraceListSFn,
} from "../-mods/external-calls.functions";

/** 链路筛选条件 */
interface TraceFilters {
	source?: string;
	status?: string;
	keyword?: string;
	startTime?: string;
	endTime?: string;
}

/** 链路状态下拉 */
const TRACE_STATUS_OPTIONS = Object.entries(TRACE_STATUS_META).map(
	([value, meta]) => ({ value, label: meta.label }),
);

export const Route = createFileRoute("/admin/_admin/external-calls/traces/")({
	component: ExternalTracesPage,
	loader: async () => {
		const [result, options] = await Promise.all([
			getExternalTraceListSFn({ data: {} }),
			getExternalCallFilterOptionsSFn(),
		]);
		return { result, options };
	},
});

function ExternalTracesPage() {
	const initial = Route.useLoaderData();
	const navigate = useNavigate();
	const [filters, setFilters] = useState<TraceFilters>({});
	const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);

	const list = useListQuery<ExternalTraceRecord, TraceFilters>({
		initial: initial.result,
		initialFilters: {},
		errorMessage: "加载调用链失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters: current }) =>
				getExternalTraceListSFn({
					data: {
						page,
						pageSize,
						sortField,
						sortOrder,
						source: current.source,
						status: current.status as never,
						keyword: current.keyword,
						startTime: current.startTime,
						endTime: current.endTime,
					},
				}),
			[],
		),
	});

	const applyNow = (patch: TraceFilters) => {
		const next = { ...filters, ...patch };
		setFilters(next);
		list.applyFilters(next);
	};

	const handleReset = () => {
		setFilters({});
		setDateRange(null);
		list.applyFilters({});
	};

	return (
		<AdminListPage
			title="调用链"
			description="一次业务动作的全过程：链内每一步都是独立的调用记录，可单独重试"
			filters={
				<AdminFilters
					onReset={handleReset}
					moreCount={
						(filters.source ? 1 : 0) +
						(filters.keyword ? 1 : 0) +
						(dateRange ? 1 : 0)
					}
					more={
						<>
							<AdminFilterItem label="来源模块">
								<Select
									allowClear
									value={filters.source}
									placeholder="全部来源"
									options={initial.options.sources.map((value) => ({
										value,
										label: value,
									}))}
									onChange={(value) => applyNow({ source: value ?? undefined })}
									style={{ width: "100%" }}
								/>
							</AdminFilterItem>
							<AdminFilterItem label="关键词">
								<Input
									allowClear
									value={filters.keyword}
									placeholder="业务引用 / 动作名"
									onChange={(event) =>
										setFilters({ ...filters, keyword: event.target.value })
									}
									onPressEnter={() =>
										applyNow({ keyword: filters.keyword || undefined })
									}
								/>
							</AdminFilterItem>
							<AdminFilterItem label="时间范围">
								<DatePicker.RangePicker
									showTime
									value={dateRange}
									style={{ width: "100%" }}
									onChange={(value) => {
										setDateRange(value as [Dayjs, Dayjs] | null);
										applyNow({
											startTime: value?.[0]?.toISOString(),
											endTime: value?.[1]?.toISOString(),
										});
									}}
								/>
							</AdminFilterItem>
						</>
					}
				>
					<Select
						allowClear
						value={filters.status}
						placeholder="全部状态"
						options={TRACE_STATUS_OPTIONS}
						onChange={(value) => applyNow({ status: value ?? undefined })}
						style={{ width: 160 }}
					/>
				</AdminFilters>
			}
		>
			<ProTable
				dataSource={list.data.records}
				columns={externalTraceColumns({
					sortProps: list.sortProps,
					onDetail: (record) =>
						void navigate({
							to: "/admin/external-calls/traces/$id",
							params: { id: record.id },
						}),
				})}
				rowKey="id"
				loading={list.loading}
				locale={{ emptyText: "暂无调用链" }}
				onChange={list.onTableChange}
				pagination={list.pagination}
			/>
		</AdminListPage>
	);
}
