/**
 * 审批时间线：每次处理一条，含意见、附件、变更摘要
 */

import {
	Descriptions,
	Empty,
	Popover,
	Space,
	Tag,
	Timeline,
	Typography,
} from "antd";
import {
	APPROVAL_ACTION_LABELS,
	type ApprovalAction,
	formatFlowValue,
	LEGACY_ACTION_LABELS,
} from "../schema";
import { ApprovalChangeDiff } from "./ApprovalChangeDiff";
import type { RecordView } from "./types";

/**
 * 动作配色：类型收窄为 ApprovalAction，枚举增删会在这里编译失败
 *
 * 数据库列是 varchar，历史数据可能带未知动作，因此查表时仍做兜底。
 */
const ACTION_COLORS: Record<ApprovalAction, string> = {
	submit: "blue",
	resubmit: "blue",
	approve: "green",
	reject: "red",
	return: "orange",
	return_to: "orange",
	transfer: "purple",
	revoke_transfer: "purple",
	add_sign: "purple",
	auto_approve: "green",
	auto_reject: "red",
	escalate: "gold",
	withdraw: "gray",
	cancel: "gray",
	suspend: "gold",
	resume: "blue",
	skip: "gray",
	condition_error: "volcano",
	cc: "default",
};

function actionColor(action: string): string {
	return (ACTION_COLORS as Record<string, string>)[action] ?? "default";
}

function actionLabel(action: string): string {
	return (
		APPROVAL_ACTION_LABELS[action as keyof typeof APPROVAL_ACTION_LABELS] ??
		LEGACY_ACTION_LABELS[action] ??
		action
	);
}

export interface ApprovalTimelineProps {
	records: readonly RecordView[];
	/** refId → 文案，用于变更对比里的引用值 */
	refLabels?: Readonly<Record<string, string>>;
	/**
	 * 附件展示地址：附件只有文件 id，读取地址由宿主决定（如 `/file/r/<id>`）。
	 * 未注入时只显示「附件 N」文本，不猜宿主路由。
	 */
	attachmentHref?: (fileId: string) => string;
}

export function ApprovalTimeline({
	records,
	refLabels,
	attachmentHref,
}: ApprovalTimelineProps) {
	if (records.length === 0) {
		return (
			<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无审批记录" />
		);
	}
	const renderAttachment = (id: string, index: number) => {
		const label = `附件 ${index + 1}`;
		if (!attachmentHref) {
			return <Typography.Text key={id}>{label}</Typography.Text>;
		}
		return (
			<Typography.Link
				// 附件按顺序编号展示即可，不需要文件名
				key={id}
				href={attachmentHref(id)}
				target="_blank"
				rel="noreferrer"
			>
				{label}
			</Typography.Link>
		);
	};
	return (
		<Timeline
			items={records.map((record) => ({
				color: actionColor(record.action),
				children: (
					<Space direction="vertical" size={4} className="w-full">
						<Space size={8} wrap>
							<Tag color={actionColor(record.action)}>
								{actionLabel(record.action)}
							</Tag>
							<Typography.Text strong>
								{record.actorName ?? "系统"}
							</Typography.Text>
							{record.nodeName ? (
								<Typography.Text type="secondary">
									{record.nodeName}
								</Typography.Text>
							) : null}
							<Typography.Text type="secondary" className="text-[12px]">
								{new Date(record.createdAt).toLocaleString("zh-CN")}
							</Typography.Text>
							{record.round > 1 ? <Tag>第 {record.round} 轮</Tag> : null}
						</Space>
						{record.targetUserName ? (
							<Typography.Text type="secondary">
								转交给 {record.targetUserName}
							</Typography.Text>
						) : null}
						{record.comment ? (
							<Typography.Paragraph className="!mb-0 whitespace-pre-wrap">
								{record.comment}
							</Typography.Paragraph>
						) : null}
						{record.attachmentIds.length > 0 ? (
							<Space size={8} wrap>
								{record.attachmentIds.map(renderAttachment)}
							</Space>
						) : null}
						{record.changes.length > 0 ? (
							<Popover
								trigger="click"
								title="本次字段变更"
								content={
									<div className="w-[520px]">
										<ApprovalChangeDiff
											changes={record.changes}
											renderValue={(change, side) => {
												const value =
													side === "before" ? change.before : change.after;
												if (Array.isArray(value)) {
													return value
														.map(
															(item) =>
																refLabels?.[String(item)] ??
																formatFlowValue(item),
														)
														.join("、");
												}
												return (
													refLabels?.[String(value)] ?? formatFlowValue(value)
												);
											}}
										/>
									</div>
								}
							>
								<Tag color="blue" className="cursor-pointer">
									变更 {record.changes.length} 项
								</Tag>
							</Popover>
						) : null}
					</Space>
				),
			}))}
		/>
	);
}

/** 详情页「审批信息」摘要 */
export function ApprovalRecordSummary({
	records,
}: {
	records: readonly RecordView[];
}) {
	const last = records[records.length - 1];
	if (!last) return null;
	return (
		<Descriptions
			size="small"
			column={2}
			items={[
				{
					key: "action",
					label: "最近动作",
					children: actionLabel(last.action),
				},
				{ key: "actor", label: "处理人", children: last.actorName ?? "系统" },
			]}
		/>
	);
}
