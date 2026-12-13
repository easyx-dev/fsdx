/**
 * 审批前后字段对比
 *
 * compact 用于时间线内联（只列字段名与箭头值），full 用于详情页（逐字段卡片）。
 * hidden 字段的变更由宿主只传 label，不传原值 —— 这里按空值渲染。
 */

import { ArrowRightOutlined } from "@ant-design/icons";
import { Empty, Space, Tag, Typography, theme } from "antd";
import { formatFlowValue, summarizeFlowChanges } from "../schema";
import type { ChangeView } from "./types";

export interface ApprovalChangeDiffProps {
	changes: readonly ChangeView[];
	/** 紧凑模式：时间线内联展示 */
	compact?: boolean;
	/** 空态文案 */
	emptyText?: string;
	/** 自定义值格式化 */
	renderValue?: (change: ChangeView, side: "before" | "after") => string;
}

const KIND_LABELS: Record<ChangeView["kind"], { text: string; color: string }> =
	{
		added: { text: "新增", color: "green" },
		removed: { text: "清空", color: "default" },
		changed: { text: "修改", color: "blue" },
	};

export function ApprovalChangeDiff({
	changes,
	compact = false,
	emptyText = "无字段变更",
	renderValue,
}: ApprovalChangeDiffProps) {
	const { token } = theme.useToken();
	if (changes.length === 0) {
		return (
			<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyText} />
		);
	}

	const formatSide = (change: ChangeView, side: "before" | "after"): string =>
		renderValue
			? renderValue(change, side)
			: formatFlowValue(side === "before" ? change.before : change.after);

	if (compact) {
		return (
			<div className="flex flex-col gap-1">
				<div className="text-[12px] opacity-70">
					{summarizeFlowChanges(changes)}
				</div>
				{changes.map((change) => (
					<div key={change.fieldKey} className="text-[13px]">
						<span className="opacity-70">{change.label}：</span>
						<span className="line-through opacity-60">
							{formatSide(change, "before")}
						</span>
						<span className="px-1">→</span>
						<span>{formatSide(change, "after")}</span>
					</div>
				))}
			</div>
		);
	}

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
			<Typography.Text type="secondary" style={{ fontSize: 12 }}>
				{summarizeFlowChanges(changes)}
			</Typography.Text>
			{changes.map((change) => {
				const kind = KIND_LABELS[change.kind];
				return (
					<div
						key={change.fieldKey}
						style={{
							padding: "10px 12px",
							border: `1px solid ${token.colorBorderSecondary}`,
							background: token.colorBgContainer,
						}}
					>
						<div
							style={{
								display: "flex",
								alignItems: "center",
								justifyContent: "space-between",
								gap: 8,
							}}
						>
							<Space size={6} wrap>
								<Tag color={kind.color} style={{ marginInlineEnd: 0 }}>
									{kind.text}
								</Tag>
								<Typography.Text strong>{change.label}</Typography.Text>
							</Space>
							<Typography.Text
								type="secondary"
								style={{ fontSize: 11, fontFamily: "monospace" }}
							>
								{change.fieldKey}
							</Typography.Text>
						</div>
						<div
							style={{
								display: "grid",
								gridTemplateColumns: "minmax(0, 1fr) auto minmax(0, 1fr)",
								gap: 10,
								alignItems: "stretch",
								marginTop: 8,
							}}
						>
							<div
								style={{
									padding: "6px 10px",
									background: token.colorErrorBg,
									borderLeft: `2px solid ${token.colorError}`,
									minWidth: 0,
								}}
							>
								<Typography.Text
									type="secondary"
									style={{ display: "block", fontSize: 11 }}
								>
									审批前
								</Typography.Text>
								<Typography.Text
									style={{
										display: "block",
										fontSize: 13,
										color: token.colorTextSecondary,
										textDecoration: "line-through",
										wordBreak: "break-word",
									}}
								>
									{formatSide(change, "before")}
								</Typography.Text>
							</div>
							<div
								style={{
									display: "flex",
									alignItems: "center",
									color: token.colorTextTertiary,
								}}
							>
								<ArrowRightOutlined />
							</div>
							<div
								style={{
									padding: "6px 10px",
									background: token.colorSuccessBg,
									borderLeft: `2px solid ${token.colorSuccess}`,
									minWidth: 0,
								}}
							>
								<Typography.Text
									type="secondary"
									style={{ display: "block", fontSize: 11 }}
								>
									审批后
								</Typography.Text>
								<Typography.Text
									strong
									style={{
										display: "block",
										fontSize: 13,
										wordBreak: "break-word",
									}}
								>
									{formatSide(change, "after")}
								</Typography.Text>
							</div>
						</div>
					</div>
				);
			})}
		</div>
	);
}
