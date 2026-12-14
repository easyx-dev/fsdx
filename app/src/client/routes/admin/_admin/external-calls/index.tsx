/**
 * 外部调用列表页：24h 健康度 + 明细筛选 + 详情抽屉 + 手动重试
 *
 * 这一页是排障主入口：先看健康度是否异常，再按系统 / 状态 / 归因收敛到具体调用，
 * 最后在详情抽屉里看尝试时间线并就地重试。
 */
import { DownloadOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	Button,
	Card,
	Col,
	DatePicker,
	Input,
	Row,
	Select,
	Statistic,
} from "antd";
import type { Dayjs } from "dayjs";
import { useCallback, useState } from "react";
import {
	AdminFilterItem,
	AdminFilters,
	AdminListPage,
	useAdminAuth,
} from "#/client/components/admin";
import {
	CALL_STATUS_OPTIONS,
	ERROR_KIND_OPTIONS,
} from "#/constants/external-call-meta";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type {
	ExternalCallRecord,
	ExternalCallStats,
} from "#/services/external-call/external-call.server";
import { sfnUnwrap } from "#/utils/sfn-error";
import { useListQuery } from "#/utils/use-list-query";
import type { ExternalCallDetail } from "./-mods/ExternalCallDetailDrawer";
import { ExternalCallDetailDrawer } from "./-mods/ExternalCallDetailDrawer";
import { externalCallColumns } from "./-mods/external-call.columns";
import {
	getExternalCallDetailSFn,
	getExternalCallFilterOptionsSFn,
	getExternalCallListSFn,
	getExternalCallStatsSFn,
	retryExternalCallSFn,
} from "./-mods/external-calls.functions";

/** 列表筛选条件 */
interface CallFilters {
	status?: string;
	system?: string;
	source?: string;
	errorKind?: string;
	keyword?: string;
	traceId?: string;
	startTime?: string;
	endTime?: string;
}

/** 空筛选（重置与初始值共用） */
const EMPTY_FILTERS: CallFilters = {};

export const Route = createFileRoute("/admin/_admin/external-calls/")({
	component: ExternalCallsPage,
	loader: async () => {
		const [result, stats, options] = await Promise.all([
			getExternalCallListSFn({ data: {} }),
			getExternalCallStatsSFn(),
			getExternalCallFilterOptionsSFn(),
		]);
		return { result, stats, options };
	},
});

function ExternalCallsPage() {
	const initial = Route.useLoaderData();
	const navigate = useNavigate();
	const { hasPermission } = useAdminAuth();
	const [filters, setFilters] = useState<CallFilters>(EMPTY_FILTERS);
	const [dateRange, setDateRange] = useState<[Dayjs, Dayjs] | null>(null);
	const [detail, setDetail] = useState<ExternalCallDetail | null>(null);
	const [detailOpen, setDetailOpen] = useState(false);
	const [detailLoading, setDetailLoading] = useState(false);
	const [retryLoading, setRetryLoading] = useState(false);

	const list = useListQuery<ExternalCallRecord, CallFilters>({
		initial: initial.result,
		initialFilters: EMPTY_FILTERS,
		errorMessage: "加载外部调用记录失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters: current }) =>
				getExternalCallListSFn({
					data: {
						page,
						pageSize,
						sortField,
						sortOrder,
						status: current.status as never,
						system: current.system,
						source: current.source,
						errorKind: current.errorKind as never,
						keyword: current.keyword,
						traceId: current.traceId,
						startTime: current.startTime,
						endTime: current.endTime,
					},
				}),
			[],
		),
	});

	const stats = initial.stats as ExternalCallStats;
	const permissions = {
		retry: hasPermission(ADMIN_PERMISSIONS.EXTERNAL_CALL_RETRY),
	};

	const applyNow = (patch: CallFilters) => {
		const next = { ...filters, ...patch };
		setFilters(next);
		list.applyFilters(next);
	};

	const handleReset = () => {
		setFilters(EMPTY_FILTERS);
		setDateRange(null);
		list.applyFilters(EMPTY_FILTERS);
	};

	const openDetail = async (id: string) => {
		setDetailOpen(true);
		setDetailLoading(true);
		const [result] = await sfnUnwrap(
			getExternalCallDetailSFn({ data: { id } }),
			{ error: "加载调用详情失败" },
		);
		setDetailLoading(false);
		if (result) setDetail(result as ExternalCallDetail);
	};

	const handleRetry = async (record: ExternalCallRecord) => {
		const [result] = await sfnUnwrap(
			retryExternalCallSFn({ data: { id: record.id } }),
			{ error: "重试失败" },
		);
		if (!result) return;
		message.success(
			`重试完成：${result.status === "success" ? "成功" : result.status}`,
		);
		await list.reload();
		if (detailOpen) await openDetail(record.id);
	};

	const handleRetryFromDrawer = async (force?: boolean) => {
		if (!detail) return;
		setRetryLoading(true);
		const [result] = await sfnUnwrap(
			retryExternalCallSFn({ data: { id: detail.call.id, force } }),
			{ error: "重试失败" },
		);
		setRetryLoading(false);
		if (!result) return;
		message.success(
			`重试完成：${result.status === "success" ? "成功" : result.status}`,
		);
		await list.reload();
		await openDetail(detail.call.id);
	};

	/** 导出链接：把当前筛选条件带进 Server Route（CSV 下载） */
	const exportHref = (() => {
		const params = new URLSearchParams();
		for (const [key, value] of Object.entries(filters)) {
			if (value) params.set(key, String(value));
		}
		const query = params.toString();
		return `/admin/external-calls/export${query ? `?${query}` : ""}`;
	})();

	const moreCount =
		(filters.system ? 1 : 0) +
		(filters.source ? 1 : 0) +
		(filters.errorKind ? 1 : 0) +
		(filters.keyword ? 1 : 0) +
		(filters.traceId ? 1 : 0) +
		(dateRange ? 1 : 0);

	return (
		<AdminListPage
			title="外部调用"
			description="所有出站调用的记录与链路；失败可按声明的重放方式重试，记录留存 90 天"
			extra={
				hasPermission(ADMIN_PERMISSIONS.EXTERNAL_CALL_EXPORT) ? (
					<Button
						icon={<DownloadOutlined />}
						href={exportHref}
						target="_blank"
						rel="noreferrer"
					>
						导出 CSV
					</Button>
				) : undefined
			}
			filters={
				<AdminFilters
					onReset={handleReset}
					moreCount={moreCount}
					more={
						<>
							<AdminFilterItem label="外部系统">
								<Select
									allowClear
									value={filters.system}
									placeholder="全部系统"
									options={initial.options.targets.map((row) => ({
										value: row.code,
										label: `${row.name}（${row.code}）`,
									}))}
									onChange={(value) => applyNow({ system: value ?? undefined })}
									style={{ width: "100%" }}
								/>
							</AdminFilterItem>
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
							<AdminFilterItem label="错误归因">
								<Select
									allowClear
									value={filters.errorKind}
									placeholder="全部归因"
									options={ERROR_KIND_OPTIONS}
									onChange={(value) =>
										applyNow({ errorKind: value ?? undefined })
									}
									style={{ width: "100%" }}
								/>
							</AdminFilterItem>
							<AdminFilterItem label="关键词">
								<Input
									allowClear
									value={filters.keyword}
									placeholder="URL / 错误信息 / 操作码"
									onChange={(event) =>
										setFilters({ ...filters, keyword: event.target.value })
									}
									onPressEnter={() =>
										applyNow({ keyword: filters.keyword || undefined })
									}
								/>
							</AdminFilterItem>
							<AdminFilterItem label="链路 ID">
								<Input
									allowClear
									value={filters.traceId}
									placeholder="精确匹配 traceId"
									onChange={(event) =>
										setFilters({ ...filters, traceId: event.target.value })
									}
									onPressEnter={() =>
										applyNow({ traceId: filters.traceId || undefined })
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
						options={CALL_STATUS_OPTIONS}
						onChange={(value) => applyNow({ status: value ?? undefined })}
						style={{ width: 160 }}
					/>
				</AdminFilters>
			}
			stats={
				<Row gutter={16}>
					<Col span={5}>
						<Card size="small">
							<Statistic title="24h 调用量" value={stats.total} />
						</Card>
					</Col>
					<Col span={5}>
						<Card size="small">
							<Statistic
								title="24h 成功率"
								value={stats.total === 0 ? "—" : stats.successRate}
								suffix={stats.total === 0 ? undefined : "%"}
							/>
						</Card>
					</Col>
					<Col span={5}>
						<Card size="small">
							<Statistic
								title="24h P95 耗时"
								value={stats.p95DurationMs}
								suffix="ms"
							/>
						</Card>
					</Col>
					<Col span={5}>
						<Card size="small">
							<Statistic
								title="待重试"
								value={stats.pendingRetry}
								valueStyle={
									stats.pendingRetry > 0
										? { color: "var(--s-warning)" }
										: undefined
								}
							/>
						</Card>
					</Col>
					<Col span={4}>
						<Card size="small">
							<Statistic
								title="已终结"
								value={stats.dead}
								valueStyle={
									stats.dead > 0 ? { color: "var(--s-danger)" } : undefined
								}
							/>
						</Card>
					</Col>
				</Row>
			}
		>
			<ProTable
				dataSource={list.data.records}
				columns={externalCallColumns({
					sortProps: list.sortProps,
					onDetail: (record) => void openDetail(record.id),
					onRetry: (record) => void handleRetry(record),
					permissions,
				})}
				rowKey="id"
				loading={list.loading}
				locale={{ emptyText: "暂无外部调用记录" }}
				onChange={list.onTableChange}
				pagination={list.pagination}
			/>
			<ExternalCallDetailDrawer
				open={detailOpen}
				detail={detail}
				loading={detailLoading}
				retryLoading={retryLoading}
				canRetry={permissions.retry}
				onRetry={(force) => void handleRetryFromDrawer(force)}
				onOpenTrace={(traceId) =>
					void navigate({
						to: "/admin/external-calls/traces/$id",
						params: { id: traceId },
					})
				}
				onClose={() => setDetailOpen(false)}
			/>
		</AdminListPage>
	);
}
