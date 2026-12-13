/**
 * 记录详情侧栏审批进度：按流程节点顺序展示本轮运行状态
 *
 * 与填写页的流程预览共用同一套竖向节点视觉，但颜色来自实例进度
 * （已完成 / 进行中 / 待进入 / 已跳过 / 已驳回），让审批人一眼看到走到哪一步。
 */

import {
	AuditOutlined,
	BranchesOutlined,
	CheckCircleOutlined,
	ClockCircleOutlined,
	PlayCircleOutlined,
	SendOutlined,
	ThunderboltOutlined,
} from "@ant-design/icons";
import {
	type ApprovalFlowConfig,
	describeFlowNode,
	describeNodeApprovers,
	FLOW_NODE_LABELS,
	type FlowNode,
	type FlowProgress,
	type ProgressNodeState,
} from "@fsdx/approval/schema";
import { Space, Tag, Typography, theme } from "antd";
import { useMemo } from "react";

const STATE_LABELS: Record<ProgressNodeState, string> = {
	done: "已完成",
	current: "进行中",
	pending: "待进入",
	skipped: "已跳过",
	rejected: "已驳回",
};

/** 节点摘要：优先展示实际处理人，其余交给包的统一文案 */
function summaryOf(
	node: FlowNode,
	assignees: readonly string[] | undefined,
): string {
	switch (node.kind) {
		case "start":
			return "提交后进入流程";
		case "end":
			return "流程结束，回写审批结果";
		case "cc": {
			const people = assignees?.length
				? assignees.join("、")
				: describeNodeApprovers(node).join("、");
			return people ? `抄送：${people}` : "未配置抄送人";
		}
		case "auto":
			return node.condition ? `条件：${node.condition}` : "无条件通过";
		case "approve": {
			const base = describeFlowNode(node);
			return assignees?.length
				? `${base} · 实际：${assignees.join("、")}`
				: base;
		}
		case "gateway":
		case "delay":
			return describeFlowNode(node);
	}
}

function iconOf(kind: FlowNode["kind"]) {
	switch (kind) {
		case "start":
			return <PlayCircleOutlined />;
		case "approve":
			return <AuditOutlined />;
		case "cc":
			return <SendOutlined />;
		case "auto":
			return <ThunderboltOutlined />;
		case "gateway":
			return <BranchesOutlined />;
		case "delay":
			return <ClockCircleOutlined />;
		case "end":
			return <CheckCircleOutlined />;
	}
}

function colorOf(
	state: ProgressNodeState | undefined,
	token: ReturnType<typeof theme.useToken>["token"],
): string {
	switch (state) {
		case "done":
			return token.colorSuccess;
		case "current":
			return token.colorPrimary;
		case "rejected":
			return token.colorError;
		case "skipped":
			return token.colorTextQuaternary;
		default:
			return token.colorBorder;
	}
}

export function ApprovalProgressTimeline({
	flow,
	progress,
	nodeAssignees,
}: {
	flow: ApprovalFlowConfig;
	progress: FlowProgress;
	nodeAssignees?: Record<string, string[]>;
}) {
	const { token } = theme.useToken();
	const nodes = useMemo(
		() =>
			[...flow.nodes].sort(
				(a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
			),
		[flow.nodes],
	);
	// 多出边的目标节点标出所属分支，避免线性时间线把并行节点误读为串行步骤
	const branchByNode = useMemo(() => {
		const outgoing = new Map<string, Array<(typeof flow.edges)[number]>>();
		for (const edge of flow.edges) {
			const list = outgoing.get(edge.source);
			if (list) list.push(edge);
			else outgoing.set(edge.source, [edge]);
		}
		const labels = new Map<string, string>();
		for (const edges of outgoing.values()) {
			if (edges.length <= 1) continue;
			edges.forEach((edge, index) => {
				const label =
					edge.label ??
					(edge.isDefault
						? "兜底"
						: edge.condition
							? `条件 ${index + 1}`
							: `分支 ${index + 1}`);
				const existing = labels.get(edge.target);
				labels.set(edge.target, existing ? `${existing} / ${label}` : label);
			});
		}
		return labels;
	}, [flow.edges]);

	return (
		<div style={{ display: "flex", flexDirection: "column" }}>
			{nodes.map((node, index) => {
				// 开始节点没有运行记录，但实例一旦创建就已经走过它
				const state =
					node.kind === "start"
						? (progress.nodeStates[node.id] ?? "done")
						: progress.nodeStates[node.id];
				const color = colorOf(state, token);
				const last = index === nodes.length - 1;
				const current = state === "current";
				return (
					<div
						key={node.id}
						style={{
							display: "flex",
							alignItems: "stretch",
							gap: 10,
						}}
					>
						<div
							style={{
								display: "flex",
								flexDirection: "column",
								alignItems: "center",
								width: 22,
								flexShrink: 0,
							}}
						>
							<span
								style={{
									display: "inline-flex",
									alignItems: "center",
									justifyContent: "center",
									width: 22,
									height: 22,
									borderRadius: "50%",
									border: `1px ${state === "skipped" ? "dashed" : "solid"} ${color}`,
									background: token.colorBgContainer,
									color,
									fontSize: 12,
									flexShrink: 0,
								}}
							>
								{iconOf(node.kind)}
							</span>
							{last ? null : (
								<span
									style={{
										flex: 1,
										width: 1,
										marginBlock: 3,
										background: token.colorBorderSecondary,
									}}
								/>
							)}
						</div>
						<div
							style={{
								minWidth: 0,
								flex: 1,
								paddingBottom: last ? 0 : 12,
								margin: current ? "0 -6px" : undefined,
								paddingInline: current ? 6 : undefined,
								background: current ? token.colorPrimaryBg : undefined,
							}}
						>
							<Space size={6} wrap>
								<Typography.Text
									strong={current || state === "done"}
									style={{ fontSize: 13 }}
								>
									{node.name ?? node.id}
								</Typography.Text>
								{node.name === FLOW_NODE_LABELS[node.kind] ? null : (
									<Tag style={{ marginInlineEnd: 0 }}>
										{FLOW_NODE_LABELS[node.kind]}
									</Tag>
								)}
								{branchByNode.has(node.id) ? (
									<Tag color="blue" style={{ marginInlineEnd: 0 }}>
										并行 · {branchByNode.get(node.id)}
									</Tag>
								) : null}
								<Typography.Text type="secondary" style={{ fontSize: 11 }}>
									{STATE_LABELS[state ?? "pending"]}
								</Typography.Text>
							</Space>
							<Typography.Text
								type="secondary"
								style={{ display: "block", fontSize: 12, marginTop: 2 }}
							>
								{summaryOf(node, nodeAssignees?.[node.id])}
							</Typography.Text>
						</div>
					</div>
				);
			})}
		</div>
	);
}
