/**
 * 投递详情抽屉：单条投递的完整排障信息 + 同批次链路
 *
 * 排障要回答三个问题：这次为什么失败（errorKind + lastError + 响应）、
 * 重试了几次（attempts / nextRetryAt）、同一批次其它渠道发出去没有（同 batch 列表）。
 */
import { formatDateTimeValue } from "@fsdx/ui-spa/table";
import { Button, Descriptions, Drawer, Space, Table, Tag } from "antd";
import type { PushDeliveryRecord } from "#/services/push/push-delivery-query.server";

interface DeliveryDetailDrawerProps {
	open: boolean;
	record: PushDeliveryRecord | null;
	/** 同批次其它投递（链路还原） */
	batchRows: PushDeliveryRecord[];
	resendLoading: boolean;
	canResend: boolean;
	onResend: () => void;
	onClose: () => void;
}

/** 状态 → 颜色 */
const STATUS_COLORS: Record<string, string> = {
	pending: "default",
	sending: "processing",
	success: "success",
	failed: "warning",
	dead: "error",
};

/** 时间格式化（到秒，排障需要精确到重试间隔） */
function formatTime(value: Date | string | null): string {
	return formatDateTimeValue(value, "dateTime") ?? "—";
}

export function DeliveryDetailDrawer({
	open,
	record,
	batchRows,
	resendLoading,
	canResend,
	onResend,
	onClose,
}: DeliveryDetailDrawerProps) {
	return (
		<Drawer
			title="投递详情"
			open={open}
			onClose={onClose}
			width={720}
			extra={
				<Space>
					<Button onClick={onClose}>关闭</Button>
					<Button
						type="primary"
						loading={resendLoading}
						disabled={!canResend || record?.status === "sending"}
						onClick={onResend}
					>
						重发
					</Button>
				</Space>
			}
			destroyOnHidden
		>
			{record && (
				<>
					<Descriptions column={2} size="small" bordered>
						<Descriptions.Item label="状态">
							<Tag color={STATUS_COLORS[record.status] ?? "default"}>
								{record.status}
							</Tag>
						</Descriptions.Item>
						<Descriptions.Item label="场景">{record.scene}</Descriptions.Item>
						<Descriptions.Item label="渠道">
							{record.channelSnapshot.name}（{record.channelSnapshot.code}）
						</Descriptions.Item>
						<Descriptions.Item label="渠道组">
							第 {(record.stageIndex ?? 0) + 1} 组
						</Descriptions.Item>
						<Descriptions.Item label="接收人">
							{record.recipient}
						</Descriptions.Item>
						<Descriptions.Item label="尝试次数">
							{record.attempts}/{record.maxAttempts}
						</Descriptions.Item>
						<Descriptions.Item label="投递时间">
							{formatTime(record.createdAt)}
						</Descriptions.Item>
						<Descriptions.Item label="下次重试">
							{formatTime(record.nextRetryAt)}
						</Descriptions.Item>
						<Descriptions.Item label="耗时">
							{record.durationMs === null ? "—" : `${record.durationMs} ms`}
						</Descriptions.Item>
						<Descriptions.Item label="响应状态">
							{record.responseStatus ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="失败归因" span={2}>
							{record.errorKind ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="标题" span={2}>
							{record.title ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="正文" span={2}>
							<pre style={{ margin: 0, whiteSpace: "pre-wrap" }}>
								{record.content ?? "—"}
							</pre>
						</Descriptions.Item>
						<Descriptions.Item label="错误" span={2}>
							{record.lastError ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="响应摘要" span={2}>
							{record.responseBody ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="请求 ID" span={2}>
							{record.requestId ?? "—"}
						</Descriptions.Item>
					</Descriptions>

					<div style={{ marginTop: 24 }}>
						<Tag style={{ marginBottom: 8 }}>同批次其它投递</Tag>
						<Table
							size="small"
							rowKey="id"
							pagination={false}
							dataSource={batchRows.filter((row) => row.id !== record.id)}
							locale={{ emptyText: "该批次只有这一条投递" }}
							columns={[
								{
									title: "渠道",
									key: "channel",
									render: (_: unknown, row: PushDeliveryRecord) =>
										row.channelSnapshot.name,
								},
								{
									title: "接收人",
									dataIndex: "recipient",
									key: "recipient",
								},
								{
									title: "状态",
									dataIndex: "status",
									key: "status",
									render: (status: string) => (
										<Tag color={STATUS_COLORS[status] ?? "default"}>
											{status}
										</Tag>
									),
								},
								{
									title: "错误",
									dataIndex: "lastError",
									key: "lastError",
									ellipsis: true,
									render: (error: string | null) => error ?? "—",
								},
							]}
						/>
					</div>
				</>
			)}
		</Drawer>
	);
}
