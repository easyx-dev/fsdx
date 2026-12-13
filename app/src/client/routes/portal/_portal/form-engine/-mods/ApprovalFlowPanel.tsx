/**
 * 填写页侧栏的审批流程面板
 *
 * 线性时间线展示节点（开始 / 审批 / 抄送 / 自动通过 / 结束），复杂分支可打开弹窗看完整图；
 * 未绑定或流程未发布时直接说明「提交后不会走审批」，避免填写完才发现配置缺失。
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
	FLOW_NODE_LABELS,
	type FlowNode,
} from "@fsdx/approval/schema";
import { ClientOnly } from "@tanstack/react-router";
import {
	Alert,
	Button,
	Card,
	Modal,
	Skeleton,
	Space,
	Tag,
	Typography,
	theme,
} from "antd";
import { lazy, Suspense, useMemo, useState } from "react";

/** 与填写页共用的后端返回结构（来自 getApprovalBindingSummarySFn） */
export type ApprovalBindingView =
	| {
			kind: "flow";
			flowId: string;
			flowName: string;
			isPublished: boolean;
			version: number | null;
			config: ApprovalFlowConfig | null;
	  }
	| { kind: "none" };

const LazyFlowGraph = lazy(() =>
	import("@fsdx/approval/designer").then((module) => ({
		default: module.ApprovalFlowGraph,
	})),
);

const KIND_LABELS = FLOW_NODE_LABELS;

/** 节点主色：开始 / 自动通过绿、审批黄、抄送蓝、网关紫、延时青、结束红 */
function accentOf(
	kind: FlowNode["kind"],
	token: ReturnType<typeof theme.useToken>["token"],
): string {
	switch (kind) {
		case "start":
		case "auto":
			return token.colorSuccess;
		case "approve":
			return token.colorWarning;
		case "cc":
			return token.colorInfo;
		case "gateway":
			return token.colorPrimary;
		case "delay":
			return token.colorTextSecondary;
		case "end":
			return token.colorError;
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

function FlowTimeline({ config }: { config: ApprovalFlowConfig }) {
	const { token } = theme.useToken();
	// 预览按节点坐标排序：先左右推进、同列再上下，足以表达常见主链与并行分支
	const nodes = useMemo(
		() =>
			[...config.nodes].sort(
				(a, b) => a.position.x - b.position.x || a.position.y - b.position.y,
			),
		[config.nodes],
	);

	return (
		<div style={{ display: "flex", flexDirection: "column", marginTop: 12 }}>
			{nodes.map((node, index) => {
				const accent = accentOf(node.kind, token);
				const last = index === nodes.length - 1;
				return (
					<div
						key={node.id}
						style={{
							display: "flex",
							alignItems: "stretch",
							gap: 12,
							minHeight: 0,
						}}
					>
						<div
							style={{
								display: "flex",
								flexDirection: "column",
								alignItems: "center",
								width: 24,
								flexShrink: 0,
							}}
						>
							<span
								style={{
									display: "inline-flex",
									alignItems: "center",
									justifyContent: "center",
									width: 24,
									height: 24,
									borderRadius: "50%",
									border: `1px solid ${accent}`,
									background: token.colorBgContainer,
									color: accent,
									fontSize: 13,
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
										marginBlock: 4,
										background: token.colorBorderSecondary,
									}}
								/>
							)}
						</div>
						<div style={{ minWidth: 0, paddingBottom: last ? 0 : 16 }}>
							<Space size={6} wrap>
								<Typography.Text strong style={{ fontSize: 13 }}>
									{node.name ?? node.id}
								</Typography.Text>
								{node.name === KIND_LABELS[node.kind] ? null : (
									<Tag style={{ marginInlineEnd: 0 }}>
										{KIND_LABELS[node.kind]}
									</Tag>
								)}
							</Space>
							<Typography.Text
								type="secondary"
								style={{ display: "block", fontSize: 12, marginTop: 2 }}
							>
								{describeFlowNode(node)}
							</Typography.Text>
						</div>
					</div>
				);
			})}
		</div>
	);
}

/** 已发布流程：时间线 + 完整流程图弹窗 */
function PublishedFlow({
	binding,
}: {
	binding: Extract<ApprovalBindingView, { kind: "flow" }>;
}) {
	const [open, setOpen] = useState(false);
	if (!binding.config) return null;
	return (
		<>
			<Card
				size="small"
				title={
					<Space size={8}>
						<span>审批流程</span>
						<Tag style={{ marginInlineEnd: 0 }}>v{binding.version ?? 1}</Tag>
					</Space>
				}
				extra={
					<Button type="link" size="small" onClick={() => setOpen(true)}>
						完整流程图
					</Button>
				}
				styles={{
					// 节点多时侧栏内部滚动，保证下方操作区始终可见
					body: { maxHeight: 420, overflowY: "auto", paddingRight: 4 },
				}}
			>
				<Typography.Text
					type="secondary"
					style={{ display: "block", fontSize: 12 }}
				>
					提交后进入「{binding.flowName}」审批
				</Typography.Text>
				<FlowTimeline config={binding.config} />
			</Card>

			<Modal
				open={open}
				onCancel={() => setOpen(false)}
				footer={null}
				width={960}
				title={`${binding.flowName} · 流程图`}
				destroyOnHidden
			>
				<ClientOnly fallback={<Skeleton active />}>
					<Suspense fallback={<Skeleton active />}>
						<LazyFlowGraph config={binding.config} height={480} />
					</Suspense>
				</ClientOnly>
			</Modal>
		</>
	);
}

export function ApprovalFlowPanel({
	binding,
}: {
	binding: ApprovalBindingView | null;
}) {
	if (!binding) {
		return (
			<Card size="small" title="审批流程">
				<Typography.Text type="secondary" style={{ fontSize: 12 }}>
					该表单未绑定审批流程，提交后直接完成；如需审批，请先在表单管理中完成绑定。
				</Typography.Text>
			</Card>
		);
	}
	if (binding.kind === "none") {
		return (
			<Card size="small" title="审批流程">
				<Typography.Text type="secondary" style={{ fontSize: 12 }}>
					该表单已明确关闭审批，提交后直接完成。
				</Typography.Text>
			</Card>
		);
	}
	if (!binding.isPublished) {
		return (
			<Card size="small" title="审批流程">
				<Alert
					type="warning"
					showIcon
					message="绑定的流程尚未发布"
					description={`「${binding.flowName}」未发布时不会启动审批，提交后单据直接完成。`}
				/>
			</Card>
		);
	}
	return <PublishedFlow binding={binding} />;
}
