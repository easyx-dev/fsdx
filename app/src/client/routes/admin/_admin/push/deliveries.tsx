/**
 * 推送投递记录页：24h 健康度 + 明细列表 + 详情链路 + 手动重发
 */
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Card, Col, Row, Select, Statistic } from "antd";
import { useCallback, useState } from "react";
import {
	AdminFilterItem,
	AdminFilters,
	AdminListPage,
	useAdminAuth,
} from "#/client/components/admin";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type {
	DeliveryStats,
	PushDeliveryRecord,
} from "#/services/push/push-delivery-query.server";
import { sfnUnwrap } from "#/utils/sfn-error";
import { useListQuery } from "#/utils/use-list-query";
import { DeliveryDetailDrawer } from "./-mods/DeliveryDetailDrawer";
import { deliveryColumns } from "./-mods/push.columns";
import {
	getDeliveryListSFn,
	getDeliveryStatsSFn,
	getSceneOptionsSFn,
	resendDeliverySFn,
} from "./-mods/push.functions";

/** 状态筛选选项 */
const STATUS_OPTIONS = [
	{ value: "", label: "全部状态" },
	{ value: "success", label: "成功" },
	{ value: "failed", label: "待重试" },
	{ value: "dead", label: "失败" },
	{ value: "pending", label: "待投递" },
	{ value: "sending", label: "投递中" },
];

export const Route = createFileRoute("/admin/_admin/push/deliveries")({
	component: DeliveriesPage,
	loader: async () => {
		const [result, stats, scenes] = await Promise.all([
			getDeliveryListSFn({ data: {} }),
			getDeliveryStatsSFn(),
			getSceneOptionsSFn(),
		]);
		return { result, stats, scenes };
	},
});

function DeliveriesPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [scene, setScene] = useState<string>("");
	const [status, setStatus] = useState<string>("");
	const [keyword, setKeyword] = useState("");
	const [detail, setDetail] = useState<PushDeliveryRecord | null>(null);
	const [resending, setResending] = useState(false);

	const list = useListQuery<
		PushDeliveryRecord,
		{ scene?: string; type?: string; keyword?: string }
	>({
		initial: initial.result,
		initialFilters: { scene: undefined, type: undefined, keyword: undefined },
		errorMessage: "加载投递记录失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters }) =>
				getDeliveryListSFn({
					data: {
						page,
						pageSize,
						sortField,
						sortOrder,
						scene: filters.scene,
						type: filters.type,
						keyword: filters.keyword,
					},
				}),
			[],
		),
	});

	const stats = initial.stats as DeliveryStats;
	const permissions = {
		resend: hasPermission(ADMIN_PERMISSIONS.PUSH_DELIVERY),
	};

	const applyNow = (patch: {
		scene?: string;
		type?: string;
		keyword?: string;
	}) => {
		list.applyFilters({ ...list.filters, ...patch });
	};

	const handleReset = () => {
		setScene("");
		setStatus("");
		setKeyword("");
		list.applyFilters({
			scene: undefined,
			type: undefined,
			keyword: undefined,
		});
	};

	const handleResend = async (record: PushDeliveryRecord) => {
		const [result] = await sfnUnwrap(
			resendDeliverySFn({ data: { id: record.id } }),
		);
		if (!result) return;
		if (!result.ok) {
			message.error(result.error ?? "重发失败");
			return;
		}
		message.success("已重新投递，可在详情里查看结果");
		setDetail(null);
		await list.reload();
	};

	const successRate =
		stats.success + stats.failed === 0
			? null
			: stats.success / (stats.success + stats.failed);

	return (
		<AdminListPage
			title="推送投递记录"
			description="每次「渠道 × 接收人」的投递明细；留存 30 天，失败可手动重发"
			filters={
				<AdminFilters
					onReset={handleReset}
					moreCount={(scene ? 1 : 0) + (keyword ? 1 : 0)}
					more={
						<>
							<AdminFilterItem label="场景">
								<Select
									allowClear
									value={scene || undefined}
									placeholder="全部场景"
									options={initial.scenes.map((s) => ({
										value: s.code,
										label: s.name,
									}))}
									onChange={(value) => {
										setScene(value ?? "");
										applyNow({ scene: value ?? undefined });
									}}
									style={{ width: "100%" }}
								/>
							</AdminFilterItem>
							<AdminFilterItem label="关键词">
								<Select
									allowClear
									mode="tags"
									maxCount={1}
									value={keyword ? [keyword] : []}
									placeholder="接收人或错误信息"
									onChange={(values: string[]) => {
										const next = values[0] ?? "";
										setKeyword(next);
										applyNow({ keyword: next || undefined });
									}}
									style={{ width: "100%" }}
								/>
							</AdminFilterItem>
						</>
					}
				>
					<Select
						value={status}
						options={STATUS_OPTIONS}
						onChange={(value) => {
							setStatus(value);
							applyNow({ type: value || undefined });
						}}
						style={{ width: 160 }}
					/>
				</AdminFilters>
			}
			stats={
				<Row gutter={16}>
					<Col span={6}>
						<Card size="small">
							<Statistic
								title="24h 成功率"
								value={
									successRate === null ? "—" : Math.round(successRate * 100)
								}
								suffix={successRate === null ? undefined : "%"}
							/>
						</Card>
					</Col>
					<Col span={6}>
						<Card size="small">
							<Statistic title="24h 失败数" value={stats.failed} />
						</Card>
					</Col>
					<Col span={6}>
						<Card size="small">
							<Statistic
								title="24h 平均耗时"
								value={stats.avgDurationMs}
								suffix="ms"
							/>
						</Card>
					</Col>
					<Col span={6}>
						<Card size="small">
							<Statistic
								title="当前积压"
								value={stats.backlog}
								valueStyle={
									stats.backlog > 0 ? { color: "var(--s-danger)" } : undefined
								}
							/>
						</Card>
					</Col>
				</Row>
			}
		>
			<ProTable
				dataSource={list.data.records}
				columns={deliveryColumns({
					sortProps: list.sortProps,
					onDetail: setDetail,
					onResend: handleResend,
					permissions,
				})}
				rowKey="id"
				loading={list.loading}
				locale={{ emptyText: "暂无投递记录" }}
				onChange={list.onTableChange}
				pagination={list.pagination}
			/>
			<DeliveryDetailDrawer
				open={Boolean(detail)}
				record={detail}
				batchRows={list.data.records.filter(
					(row) => row.batchId === detail?.batchId,
				)}
				resendLoading={resending}
				canResend={permissions.resend}
				onResend={() => {
					if (!detail) return;
					setResending(true);
					void handleResend(detail).finally(() => setResending(false));
				}}
				onClose={() => setDetail(null)}
			/>
		</AdminListPage>
	);
}
