/**
 * 调用链详情页：瀑布图 + 链级重试 + 步骤明细
 *
 * 链路是一等公民：它回答「这次业务动作到底调了哪些外部接口、哪一步拖慢或失败」，
 * 单条调用的深挖交给抽屉，避免在这里堆两套详情。
 */
import { EyeOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { actionsWidth, TableOperate } from "@fsdx/ui-spa/table";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Button, Card, Descriptions, Space, Table, Tag } from "antd";
import { useState } from "react";
import { AdminPageContent, useAdminAuth } from "#/client/components/admin";
import {
	CALL_KIND_LABELS,
	callStatusMeta,
	errorKindMeta,
	traceStatusMeta,
} from "#/constants/external-call-meta";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type { ExternalCallRecord } from "#/services/external-call/external-call.server";
import { sfnUnwrap } from "#/utils/sfn-error";
import type { ExternalCallDetail } from "./-mods/ExternalCallDetailDrawer";
import { ExternalCallDetailDrawer } from "./-mods/ExternalCallDetailDrawer";
import {
	getExternalCallDetailSFn,
	getExternalTraceDetailSFn,
	retryExternalTraceSFn,
} from "./-mods/external-calls.functions";
import { TraceWaterfall } from "./-mods/TraceWaterfall";

export const Route = createFileRoute("/admin/_admin/external-calls/traces/$id")(
	{
		component: TraceDetailPage,
		loader: async ({ params }) =>
			getExternalTraceDetailSFn({ data: { traceId: params.id } }),
	},
);

function TraceDetailPage() {
	const { trace, calls } = Route.useLoaderData();
	const navigate = useNavigate();
	const { hasPermission } = useAdminAuth();
	const [retrying, setRetrying] = useState(false);
	const [detail, setDetail] = useState<ExternalCallDetail | null>(null);
	const [detailOpen, setDetailOpen] = useState(false);

	const meta = traceStatusMeta(trace.status);
	const canRetry = hasPermission(ADMIN_PERMISSIONS.EXTERNAL_CALL_RETRY);
	// 计数按实际步骤算：跳过与取消既不算成功也不算失败，直接照抄链路上的计数会读不出对账关系
	const successCount = calls.filter((row) => row.status === "success").length;
	const failedCount = calls.filter(
		(row) => row.status === "failed" || row.status === "dead",
	).length;
	const skippedCount = calls.filter(
		(row) => row.status === "skipped" || row.status === "canceled",
	).length;

	const handleRetryAll = async () => {
		setRetrying(true);
		const [result] = await sfnUnwrap(
			retryExternalTraceSFn({ data: { traceId: trace.id } }),
			{ error: "链路重试失败" },
		);
		setRetrying(false);
		if (!result) return;
		message.success(
			`已重试 ${result.attempted} 个失败步骤，成功 ${result.succeeded} 个`,
		);
		await navigate({
			to: "/admin/external-calls/traces/$id",
			params: { id: trace.id },
		});
	};

	const openDetail = async (call: ExternalCallRecord) => {
		setDetailOpen(true);
		const [result] = await sfnUnwrap(
			getExternalCallDetailSFn({ data: { id: call.id } }),
			{ error: "加载调用详情失败" },
		);
		if (result) setDetail(result as ExternalCallDetail);
	};

	return (
		<AdminPageContent
			title={`调用链 · ${trace.source}${trace.name ? ` · ${trace.name}` : ""}`}
			description={`链路 ID：${trace.id}`}
			extra={
				<Space>
					<Button
						onClick={() =>
							void navigate({ to: "/admin/external-calls/traces" })
						}
					>
						返回列表
					</Button>
					<Button
						type="primary"
						loading={retrying}
						disabled={!canRetry || failedCount === 0}
						title={
							canRetry
								? failedCount === 0
									? "该链路没有可重试的失败步骤"
									: "重试该链所有失败步骤"
								: "无『重试外部调用』权限"
						}
						onClick={() => void handleRetryAll()}
					>
						重试全部失败步骤（{failedCount}）
					</Button>
				</Space>
			}
		>
			<Card size="small" style={{ marginBottom: 16 }}>
				<Descriptions column={4} size="small">
					<Descriptions.Item label="状态">
						<Tag color={meta.tone === "danger" ? "error" : meta.tone}>
							{meta.label}
						</Tag>
					</Descriptions.Item>
					<Descriptions.Item label="步骤">
						{calls.length}（成功 {successCount} / 失败 {failedCount}
						{skippedCount > 0 ? ` / 跳过 ${skippedCount}` : ""}）
					</Descriptions.Item>
					<Descriptions.Item label="总耗时">
						{trace.durationMs === null ? "—" : `${trace.durationMs} ms`}
					</Descriptions.Item>
					<Descriptions.Item label="业务引用">
						{trace.sourceRef ?? "—"}
					</Descriptions.Item>
				</Descriptions>
			</Card>

			<Card size="small" title="瀑布图" style={{ marginBottom: 16 }}>
				<TraceWaterfall
					calls={calls}
					onSelect={(call) => void openDetail(call)}
				/>
			</Card>

			<Card size="small" title="步骤明细">
				<Table
					size="small"
					rowKey="id"
					pagination={false}
					dataSource={calls}
					locale={{ emptyText: "该链路没有调用步骤" }}
					columns={[
						{
							title: "#",
							dataIndex: "stepIndex",
							key: "stepIndex",
							width: 56,
							render: (index: number | null) => index ?? "—",
						},
						{
							title: "操作",
							dataIndex: "operation",
							key: "operation",
							width: 220,
							ellipsis: true,
							render: (operation: string, record: ExternalCallRecord) => (
								<span>
									{operation}
									<Tag style={{ marginLeft: 8 }}>
										{CALL_KIND_LABELS[record.kind] ?? record.kind}
									</Tag>
								</span>
							),
						},
						{
							title: "状态",
							dataIndex: "status",
							key: "status",
							width: 100,
							render: (status: string) => {
								const statusMeta = callStatusMeta(status);
								return (
									<Tag
										color={
											statusMeta.tone === "danger" ? "error" : statusMeta.tone
										}
									>
										{statusMeta.label}
									</Tag>
								);
							},
						},
						{
							title: "归因",
							dataIndex: "errorKind",
							key: "errorKind",
							width: 120,
							render: (kind: string | null) => {
								const kindMeta = errorKindMeta(kind);
								return kindMeta ? (
									<Tag
										color={kindMeta.tone === "danger" ? "error" : kindMeta.tone}
									>
										{kindMeta.label}
									</Tag>
								) : (
									"—"
								);
							},
						},
						{
							title: "尝试",
							key: "attempts",
							width: 80,
							render: (_: unknown, record: ExternalCallRecord) =>
								`${record.attemptCount}/${record.maxAttempts}`,
						},
						{
							title: "耗时",
							dataIndex: "durationMs",
							key: "durationMs",
							width: 100,
							render: (duration: number | null) =>
								duration === null ? "—" : `${duration} ms`,
						},
						{
							title: "错误",
							dataIndex: "lastError",
							key: "lastError",
							ellipsis: true,
							render: (error: string | null) => error ?? "—",
						},
						{
							title: "操作",
							key: "actions",
							width: actionsWidth("详情"),
							render: (_: unknown, record: ExternalCallRecord) => (
								<TableOperate>
									<TableOperate.Custom>
										<Button
											type="link"
											size="small"
											icon={<EyeOutlined />}
											onClick={() => void openDetail(record)}
										>
											详情
										</Button>
									</TableOperate.Custom>
								</TableOperate>
							),
						},
					]}
				/>
			</Card>

			<ExternalCallDetailDrawer
				open={detailOpen}
				detail={detail}
				canRetry={canRetry}
				onRetry={() => setDetailOpen(false)}
				onClose={() => setDetailOpen(false)}
			/>
		</AdminPageContent>
	);
}
