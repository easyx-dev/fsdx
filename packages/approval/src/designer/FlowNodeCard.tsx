/**
 * 画布节点卡片：类型化配色与信息摘要
 *
 * 开始/结束用窄卡片与终端文案，审批/抄送/自动通过用不同主色与图标区分；
 * 节点上的操作统一走右键菜单，卡片本身只做展示。
 */

import {
	AuditOutlined,
	BranchesOutlined,
	CheckCircleOutlined,
	ClockCircleOutlined,
	ExclamationCircleOutlined,
	PlayCircleOutlined,
	SendOutlined,
	ThunderboltOutlined,
} from "@ant-design/icons";
import { Handle, type Node, type NodeProps, Position } from "@xyflow/react";
import { Tooltip, Typography, theme } from "antd";
import type { ReactNode } from "react";
import {
	describeFlowNode,
	describeNodeApprovers,
	FLOW_NODE_LABELS,
	type FlowNode,
	type FlowNodeKind,
	GATEWAY_DIRECTION_LABELS,
	GATEWAY_MODE_LABELS,
	type ProgressNodeState,
} from "../schema";

/** 画布节点数据 */
export interface ApprovalCanvasNodeData extends Record<string, unknown> {
	node: FlowNode;
	progress?: ProgressNodeState;
	/** 该节点的校验问题级别（error 红边、warn 虚线橙边） */
	issue?: "error" | "warn";
	issueMessages?: readonly string[];
}

export type ApprovalCanvasNode = Node<ApprovalCanvasNodeData>;

const NODE_WIDTH = 190;
const TERMINAL_WIDTH = 120;

const KIND_LABELS: Record<FlowNodeKind, string> = FLOW_NODE_LABELS;

/** 进度色：全部走 antd token */
function progressStyle(
	progress: ProgressNodeState | undefined,
	token: ReturnType<typeof theme.useToken>["token"],
): { borderColor: string; background: string; borderStyle?: "dashed" } {
	switch (progress) {
		case "done":
			return {
				borderColor: token.colorSuccess,
				background: token.colorSuccessBg,
			};
		case "current":
			return {
				borderColor: token.colorPrimary,
				background: token.colorPrimaryBg,
			};
		case "rejected":
			return { borderColor: token.colorError, background: token.colorErrorBg };
		case "skipped":
			return {
				borderColor: token.colorBorder,
				background: token.colorFillQuaternary,
				borderStyle: "dashed",
			};
		default:
			return {
				borderColor: token.colorBorder,
				background: token.colorBgContainer,
			};
	}
}

/** 按节点类型取主色、图标与终端文案 */
function kindAppearance(
	node: FlowNode,
	token: ReturnType<typeof theme.useToken>["token"],
): {
	accent: string;
	width: number;
	icon: ReactNode;
	hint?: string;
} {
	switch (node.kind) {
		case "start":
			return {
				accent: token.colorSuccess,
				width: TERMINAL_WIDTH,
				icon: <PlayCircleOutlined />,
				hint: "提交后从这里进入流程",
			};
		case "end":
			return {
				accent: token.colorError,
				width: TERMINAL_WIDTH,
				icon: <CheckCircleOutlined />,
				hint: "流程结束，回写审批结果",
			};
		case "approve":
			return {
				accent: token.colorWarning,
				width: NODE_WIDTH,
				icon: <AuditOutlined />,
			};
		case "cc":
			return {
				// 门户主题把 info 收敛为主色，抄送借用色板蓝，保证与审批 / 自动通过明显区分
				accent:
					(token as unknown as Record<string, string>).blue6 ??
					token.colorLink ??
					token.colorPrimary,
				width: NODE_WIDTH,
				icon: <SendOutlined />,
			};
		case "auto":
			return {
				accent: token.colorSuccess,
				width: NODE_WIDTH,
				icon: <ThunderboltOutlined />,
			};
		case "gateway":
			return {
				accent: token.colorPrimary,
				width: NODE_WIDTH,
				icon: <BranchesOutlined />,
				hint: `${GATEWAY_MODE_LABELS[node.mode]}${GATEWAY_DIRECTION_LABELS[node.direction]}`,
			};
		case "delay":
			return {
				accent: token.colorTextSecondary,
				width: NODE_WIDTH,
				icon: <ClockCircleOutlined />,
			};
	}
}

export function FlowNodeCard({
	data,
	selected,
}: NodeProps<ApprovalCanvasNode>) {
	const { token } = theme.useToken();
	const { node, progress, issue, issueMessages = [] } = data;
	const kind = kindAppearance(node, token);
	const progressColor = progress ? progressStyle(progress, token) : null;
	const approvers = describeNodeApprovers(node);
	const accent = progressColor?.borderColor ?? kind.accent;
	const isTerminal = node.kind === "start" || node.kind === "end";
	const issueColor =
		issue === "error"
			? token.colorError
			: issue === "warn"
				? token.colorWarning
				: undefined;

	const card = (
		<div
			className="rounded border px-3 py-2 shadow-sm"
			style={{
				position: "relative",
				width: kind.width,
				padding: isTerminal ? "6px 12px" : undefined,
				borderColor: selected
					? token.colorPrimary
					: (issueColor ??
						progressColor?.borderColor ??
						(isTerminal ? kind.accent : token.colorBorder)),
				background: progressColor?.background ?? token.colorBgContainer,
				borderStyle: issue === "warn" ? "dashed" : progressColor?.borderStyle,
				// 边框宽度恒定，选中/问题状态用同色描边阴影加粗，避免卡片内容与节点尺寸重排
				borderWidth: 1,
				boxShadow: selected
					? `0 0 0 1px ${token.colorPrimary}`
					: issueColor
						? `0 0 0 1px ${issueColor}`
						: undefined,
			}}
		>
			{issue ? (
				<Tooltip title={issueMessages.join("；")}>
					<span
						style={{
							position: "absolute",
							top: -9,
							right: -9,
							display: "inline-flex",
							alignItems: "center",
							justifyContent: "center",
							width: 16,
							height: 16,
							borderRadius: "50%",
							background: token.colorBgContainer,
							color: issueColor,
							fontSize: 14,
							zIndex: 5,
						}}
					>
						<ExclamationCircleOutlined />
					</span>
				</Tooltip>
			) : null}
			{isTerminal ? null : (
				<span
					aria-hidden
					style={{
						position: "absolute",
						left: 0,
						top: 0,
						bottom: 0,
						width: 3,
						background: accent,
					}}
				/>
			)}
			{node.kind !== "start" ? (
				<Handle
					type="target"
					position={Position.Left}
					style={{ background: token.colorTextTertiary }}
				/>
			) : null}

			{isTerminal ? (
				<div className="flex items-center justify-center gap-1.5">
					<span
						style={{ color: kind.accent, display: "inline-flex", fontSize: 13 }}
					>
						{kind.icon}
					</span>
					<Typography.Text
						strong
						style={{ fontSize: 13.5, letterSpacing: 0.3 }}
					>
						{node.name ?? node.id}
					</Typography.Text>
				</div>
			) : (
				<>
					<div className="flex items-center justify-between gap-1">
						<span className="flex min-w-0 items-center gap-1">
							<span style={{ color: kind.accent, display: "inline-flex" }}>
								{kind.icon}
							</span>
							<Typography.Text strong ellipsis style={{ maxWidth: 120 }}>
								{node.name ?? node.id}
							</Typography.Text>
						</span>
						<Typography.Text type="secondary" className="text-[11px]">
							{KIND_LABELS[node.kind]}
						</Typography.Text>
					</div>
					{node.kind === "approve" ? (
						<ApproveDetail node={node} approvers={approvers} />
					) : null}
					{node.kind === "cc" ? (
						<div className="mt-1 flex flex-col gap-0.5">
							<Typography.Text
								className="text-[11px]"
								ellipsis={{ tooltip: approvers.join("、") }}
							>
								{approvers.join("、") || "未配置抄送人"}
							</Typography.Text>
							<Typography.Text type="secondary" className="text-[11px]">
								到达即通知，不产生待办
							</Typography.Text>
						</div>
					) : null}
					{node.kind === "auto" ? (
						<Typography.Text
							type="secondary"
							className="mt-1 block text-[11px]"
							ellipsis={{
								tooltip: node.condition
									? `条件：${node.condition}`
									: "无条件 · 直接通过",
							}}
						>
							{node.condition ? `条件：${node.condition}` : "无条件 · 直接通过"}
						</Typography.Text>
					) : null}
				</>
			)}

			{node.kind !== "end" ? (
				<Handle
					type="source"
					position={Position.Right}
					style={{ background: token.colorTextTertiary }}
				/>
			) : null}
		</div>
	);

	return kind.hint ? (
		<Tooltip
			title={kind.hint}
			getPopupContainer={(trigger) => trigger.ownerDocument.body}
		>
			{card}
		</Tooltip>
	) : (
		card
	);
}

/** 审批节点摘要：文案统一由 describeFlowNode 生成，卡片不再自己拼一套 */
function ApproveDetail({
	node,
	approvers,
}: {
	node: Extract<FlowNode, { kind: "approve" }>;
	approvers: readonly string[];
}) {
	const summary = describeFlowNode(node);
	return (
		<div className="mt-1 flex flex-col gap-0.5">
			<Typography.Text
				type="secondary"
				className="text-[11px]"
				ellipsis={{ tooltip: summary }}
			>
				{summary}
			</Typography.Text>
			<Typography.Text
				className="text-[11px]"
				ellipsis={{ tooltip: approvers.join("、") }}
			>
				{approvers.join("、") || "未配置审批人"}
			</Typography.Text>
		</div>
	);
}
