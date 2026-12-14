/**
 * 调用详情抽屉：单条调用的完整排障信息
 *
 * 排障要回答四个问题：哪一步失败（system / operation / 链路）、为什么失败（归因 + 状态码 +
 * 响应摘要）、重试了几次且谁点的（尝试时间线）、能不能再试一次（重放方式与前置换条件）。
 */
import { formatDateTimeValue } from "@fsdx/ui-spa/table";
import {
	Button,
	Collapse,
	Descriptions,
	Drawer,
	Space,
	Table,
	Tag,
} from "antd";
import {
	ATTEMPT_STATUS_META,
	CALL_KIND_LABELS,
	CAPTURE_META,
	callStatusMeta,
	errorKindMeta,
	REPLAY_MODE_META,
} from "#/constants/external-call-meta";
import type {
	ExternalAttemptRecord,
	ExternalCallRecord,
	ExternalTraceRecord,
} from "#/services/external-call/external-call.server";

/** 抽屉入参 */
export interface ExternalCallDetail {
	call: ExternalCallRecord;
	attempts: ExternalAttemptRecord[];
	trace?: ExternalTraceRecord;
	retryBlockedReason?: string;
}

interface ExternalCallDetailDrawerProps {
	open: boolean;
	detail: ExternalCallDetail | null;
	loading?: boolean;
	retryLoading?: boolean;
	canRetry: boolean;
	onRetry: (force?: boolean) => void;
	onOpenTrace?: (traceId: string) => void;
	onClose: () => void;
}

/** 时间格式化：排障需要精确到秒，重试间隔按秒读 */
function formatTime(value: Date | string | null | undefined): string {
	return formatDateTimeValue(value, "dateTime") ?? "—";
}

/** JSON 预览：快照与响应体都可能较长，统一折行展示 */
function JsonBlock({ value }: { value: unknown }) {
	if (value === null || value === undefined || value === "") {
		return <span>—</span>;
	}
	const text =
		typeof value === "string" ? value : JSON.stringify(value, null, 2);
	return (
		<pre
			style={{
				margin: 0,
				whiteSpace: "pre-wrap",
				maxHeight: 240,
				overflow: "auto",
			}}
		>
			{text}
		</pre>
	);
}

export function ExternalCallDetailDrawer({
	open,
	detail,
	loading,
	retryLoading,
	canRetry,
	onRetry,
	onOpenTrace,
	onClose,
}: ExternalCallDetailDrawerProps) {
	const call = detail?.call;
	const statusMeta = call ? callStatusMeta(call.status) : undefined;
	const kindMeta = call ? errorKindMeta(call.errorKind) : undefined;
	const replayMeta = call ? REPLAY_MODE_META[call.replayMode] : undefined;
	const blocked =
		detail?.retryBlockedReason ??
		(canRetry ? undefined : "无『重试外部调用』权限");

	return (
		<Drawer
			title="调用详情"
			open={open}
			onClose={onClose}
			width={760}
			loading={loading}
			extra={
				<Space>
					<Button onClick={onClose}>关闭</Button>
					<Button
						type="primary"
						loading={retryLoading}
						disabled={Boolean(blocked)}
						title={blocked}
						onClick={() => onRetry(Boolean(call && call.status === "success"))}
					>
						重试
					</Button>
				</Space>
			}
			destroyOnHidden
		>
			{call && (
				<>
					<Descriptions column={2} size="small" bordered>
						<Descriptions.Item label="状态">
							<Tag
								color={
									statusMeta?.tone === "danger" ? "error" : statusMeta?.tone
								}
							>
								{statusMeta?.label ?? call.status}
							</Tag>
						</Descriptions.Item>
						<Descriptions.Item label="外部系统">
							{call.system}
						</Descriptions.Item>
						<Descriptions.Item label="操作码">
							{call.operation}（{CALL_KIND_LABELS[call.kind] ?? call.kind}）
						</Descriptions.Item>
						<Descriptions.Item label="HTTP 状态">
							{call.httpStatus ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="请求">
							{call.method ?? "—"} {call.url ?? ""}
						</Descriptions.Item>
						<Descriptions.Item label="耗时">
							{call.durationMs === null ? "—" : `${call.durationMs} ms`}
						</Descriptions.Item>
						<Descriptions.Item label="尝试次数">
							{call.attemptCount}/{call.maxAttempts}
						</Descriptions.Item>
						<Descriptions.Item label="下次重试">
							{formatTime(call.nextRetryAt)}
						</Descriptions.Item>
						<Descriptions.Item label="失败归因">
							{kindMeta ? (
								<Tag
									color={kindMeta.tone === "danger" ? "error" : kindMeta.tone}
								>
									{kindMeta.label}
								</Tag>
							) : (
								"—"
							)}
							{kindMeta && (
								<span
									style={{
										marginLeft: 8,
										color: "var(--s-text-tertiary)",
									}}
								>
									{kindMeta.hint}
								</span>
							)}
						</Descriptions.Item>
						<Descriptions.Item label="重放方式">
							{replayMeta?.label ?? call.replayMode}
							<span style={{ marginLeft: 8, color: "var(--s-text-tertiary)" }}>
								{replayMeta?.hint}
							</span>
						</Descriptions.Item>
						<Descriptions.Item label="采集级别" span={2}>
							{CAPTURE_META[call.requestSnapshot?.capture ?? "none"]?.label ??
								"—"}
						</Descriptions.Item>
						<Descriptions.Item label="开始时间">
							{formatTime(call.startedAt ?? call.createdAt)}
						</Descriptions.Item>
						<Descriptions.Item label="请求 ID">
							{call.requestId ?? "—"}
						</Descriptions.Item>
						<Descriptions.Item label="操作者" span={2}>
							{call.operatorName ?? "系统"}
						</Descriptions.Item>
						<Descriptions.Item label="调用链" span={2}>
							{detail?.trace && onOpenTrace ? (
								<Space>
									<Tag color="processing">
										{detail.trace.source}
										{detail.trace.name ? ` · ${detail.trace.name}` : ""}
									</Tag>
									<TypographyLink onClick={() => onOpenTrace(detail.trace!.id)}>
										查看链路瀑布
									</TypographyLink>
								</Space>
							) : (
								"—"
							)}
						</Descriptions.Item>
						<Descriptions.Item label="错误信息" span={2}>
							<JsonBlock value={call.lastError} />
						</Descriptions.Item>
					</Descriptions>

					<Collapse
						style={{ marginTop: 24 }}
						defaultActiveKey={["attempts"]}
						items={[
							{
								key: "attempts",
								label: `尝试时间线（${detail.attempts.length}）`,
								children: (
									<Table
										size="small"
										rowKey="id"
										pagination={false}
										dataSource={detail.attempts}
										locale={{ emptyText: "该调用尚未产生尝试记录" }}
										columns={[
											{
												title: "#",
												dataIndex: "attemptNo",
												key: "attemptNo",
												width: 56,
												render: (no: number) => (no === 0 ? "中断" : no),
											},
											{
												title: "触发",
												dataIndex: "trigger",
												key: "trigger",
												width: 72,
												render: (trigger: string) =>
													trigger === "manual" ? "手动" : "自动",
											},
											{
												title: "结果",
												dataIndex: "status",
												key: "status",
												width: 84,
												render: (status: string) => {
													const meta =
														ATTEMPT_STATUS_META[
															status as keyof typeof ATTEMPT_STATUS_META
														];
													return (
														<Tag
															color={
																meta?.tone === "danger"
																	? "error"
																	: (meta?.tone ?? "default")
															}
														>
															{meta?.label ?? status}
														</Tag>
													);
												},
											},
											{
												title: "HTTP",
												dataIndex: "httpStatus",
												key: "httpStatus",
												width: 72,
												render: (status: number | null) => status ?? "—",
											},
											{
												title: "耗时",
												dataIndex: "durationMs",
												key: "durationMs",
												width: 90,
												render: (duration: number | null) =>
													duration === null ? "—" : `${duration} ms`,
											},
											{
												title: "操作人",
												dataIndex: "operatorName",
												key: "operatorName",
												// 无档位：姓名 3~4 字 + 内边距，取 100
												width: 100,
												render: (name: string | null) => name ?? "自动",
											},
											{
												title: "错误",
												dataIndex: "error",
												key: "error",
												ellipsis: true,
												render: (error: string | null) => error ?? "—",
											},
										]}
									/>
								),
							},
							{
								key: "snapshot",
								label: "请求快照（已脱敏）",
								children: <JsonBlock value={call.requestSnapshot} />,
							},
							{
								key: "response",
								label: "响应摘要",
								children: <JsonBlock value={call.responseBody} />,
							},
							{
								key: "replay",
								label: "重放载荷",
								children: <JsonBlock value={call.replayPayload} />,
							},
						]}
					/>
				</>
			)}
		</Drawer>
	);
}

/** 站内链接：避免引入路由跳转依赖，统一用 antd 的链接样式 */
function TypographyLink({
	onClick,
	children,
}: {
	onClick: () => void;
	children: React.ReactNode;
}) {
	return (
		<Button type="link" size="small" style={{ padding: 0 }} onClick={onClick}>
			{children}
		</Button>
	);
}
