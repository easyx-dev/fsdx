/**
 * 审批流程编排器（xyflow 画布）
 *
 * 布局与表单设计器对齐：56px 三段式顶栏（左标题 / 中模式切换 / 右操作）、
 * 中间画布、右侧节点配置与 AI；添加节点走节点 / 连线的右键菜单，窄屏只留右栏抽屉。
 * 宿主必须用 ClientOnly + 动态 import 挂载（浏览器 API 与画布样式）。
 */

import {
	ApartmentOutlined,
	CodeOutlined,
	EditOutlined,
	ExclamationCircleOutlined,
	EyeOutlined,
	SettingOutlined,
} from "@ant-design/icons";
import {
	Alert,
	Button,
	Drawer,
	Grid,
	Modal,
	Popconfirm,
	Popover,
	Segmented,
	Space,
	Tabs,
	theme,
} from "antd";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { applyFlowOperations, type FlowOperation } from "../ai";
import {
	type ApprovalFlowConfig,
	autoLayoutFlow,
	type FlowIssue,
	hasBlockingFlowIssue,
	listUpstreamNodes,
	parseApprovalFlow,
} from "../schema";
import { useApprovalAiChat } from "./chat/use-approval-ai-chat";
import { DesignerAiPanel } from "./DesignerAiPanel";
import { useApprovalDesigner } from "./designer-state";
import { EdgeInspector } from "./EdgeInspector";
import { EditableTitle } from "./EditableTitle";
import { FlowSurface } from "./FlowSurface";
import { NodeInspector } from "./NodeInspector";
import type { ApprovalDesignerProps } from "./types";

/** AI 入口的装饰性品牌渐变（与表单设计器一致，不随主题令牌切换） */
const AI_GRADIENT = "linear-gradient(90deg, #8b5cf6 0%, #3b82f6 100%)";

/** 校验问题入口：有问题才出现，阻断态标红（与表单设计器同口径） */
function IssuePopover({ issues }: { issues: readonly FlowIssue[] }) {
	if (issues.length === 0) return null;
	const blocking = hasBlockingFlowIssue(issues);
	return (
		<Popover
			title={`校验发现 ${issues.length} 个问题`}
			content={
				<ul style={{ margin: 0, paddingLeft: 18, maxWidth: 420 }}>
					{issues.map((issue) => (
						<li key={`${issue.code}-${issue.path ?? ""}`}>
							[{issue.severity === "error" ? "error" : "warn"}]{" "}
							{issue.path ? `${issue.path}：` : ""}
							{issue.message}
						</li>
					))}
				</ul>
			}
		>
			<Button
				type="link"
				size="small"
				danger={blocking}
				icon={<ExclamationCircleOutlined />}
			>
				{blocking ? "存在阻断问题" : "有校验提醒"}
			</Button>
		</Popover>
	);
}

/** 普通面板：占满 Tab 内容区并在内部滚动 */
function ScrollPane({ children }: { children: ReactNode }) {
	return (
		<div
			style={{ height: "100%", overflowY: "auto", padding: "12px 16px 24px" }}
		>
			{children}
		</div>
	);
}

export function ApprovalDesigner(props: ApprovalDesignerProps) {
	const { token } = theme.useToken();
	const screens = Grid.useBreakpoint();
	const compact = !screens.lg;
	const [config, setConfig] = useState<ApprovalFlowConfig>(props.config);
	const [jsonOpen, setJsonOpen] = useState(false);
	const [panelOpen, setPanelOpen] = useState(false);
	const [rightTab, setRightTab] = useState("node");
	const [mode, setMode] = useState<"edit" | "preview">("edit");
	const [fitViewNonce, setFitViewNonce] = useState(0);

	// 宿主重新载入（发布/版本切换）时同步画布
	useEffect(() => {
		setConfig(props.config);
	}, [props.config]);

	/** 画布编辑：先更新本地，再通知宿主（自动保存草稿依赖该回调） */
	const applyConfig = useCallback(
		(next: ApprovalFlowConfig) => {
			setConfig(next);
			props.onChange?.(next);
		},
		[props.onChange],
	);

	const designer = useApprovalDesigner({
		config,
		fields: props.subjectFields,
		onChange: applyConfig,
		onIssuesChange: props.onIssuesChange,
	});

	const aiController = useApprovalAiChat(props.ai, () => ({
		config,
		selectedNodeId: designer.selectedId,
	}));

	const blocking = hasBlockingFlowIssue(designer.issues);
	const readOnly = Boolean(props.readOnly) || mode === "preview";

	const applyPatch = (
		operations: FlowOperation[],
	): { issues: readonly FlowIssue[] } => {
		const applied = applyFlowOperations(config, operations);
		if (applied.errors.length > 0) {
			return {
				issues: applied.errors.map((message) => ({
					code: "patch",
					message,
					severity: "error" as const,
				})),
			};
		}
		const parsed = parseApprovalFlow(applied.config);
		if (!parsed.ok) {
			return {
				issues: parsed.issues.map((issue) => ({
					code: "structure",
					message: issue.message,
					severity: "error" as const,
				})),
			};
		}
		applyConfig(parsed.config);
		return { issues: designer.issues };
	};

	const header = (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "1fr auto 1fr",
				alignItems: "center",
				columnGap: 12,
				height: 56,
				minHeight: 56,
				flexShrink: 0,
				paddingInline: 16,
				borderBottom: `1px solid ${token.colorBorderSecondary}`,
				background: token.colorBgContainer,
				minWidth: 0,
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					minWidth: 0,
					overflow: "hidden",
				}}
			>
				{props.headerLeading}
				<EditableTitle
					value={props.title ?? config.title ?? "审批流程"}
					onRename={readOnly ? undefined : props.onRename}
				/>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						minWidth: 0,
						overflow: "hidden",
						flexShrink: 1,
					}}
				>
					{props.headerSecondary}
				</div>
				<IssuePopover issues={designer.issues} />
			</div>

			<div
				style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}
			>
				<Button
					disabled={readOnly}
					icon={<ApartmentOutlined />}
					onClick={() => {
						designer.replaceConfig(autoLayoutFlow(config));
						setFitViewNonce((nonce) => nonce + 1);
					}}
				>
					自动布局
				</Button>
				<Segmented
					value={mode}
					onChange={(value) => {
						const next = value as "edit" | "preview";
						setMode(next);
						if (next === "preview") designer.select(null);
					}}
					options={[
						{
							value: "edit",
							label: (
								<Space size={4}>
									<EditOutlined />
									{compact ? null : "设计"}
								</Space>
							),
						},
						{
							value: "preview",
							label: (
								<Space size={4}>
									<EyeOutlined />
									{compact ? null : "预览"}
								</Space>
							),
						},
					]}
				/>
			</div>

			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					justifyContent: "flex-end",
					minWidth: 0,
				}}
			>
				{compact ? (
					<Button
						icon={<SettingOutlined />}
						aria-label="节点配置"
						onClick={() => setPanelOpen(true)}
					/>
				) : null}
				{props.headerStatus}
				<Button
					icon={<CodeOutlined />}
					aria-label="查看流程 JSON"
					onClick={() => setJsonOpen(true)}
				>
					{compact ? null : "JSON"}
				</Button>
				{props.headerAfterJsonActions}
				<Button
					onClick={() => void props.onSave(config)}
					loading={props.saving}
					disabled={readOnly}
				>
					保存草稿
				</Button>
				{props.onPublish ? (
					<Popconfirm
						title="发布后新提交立即按新版流转"
						description="发布会把当前画布固化为不可变版本；在途单据仍按原快照推进。"
						okText="发布"
						cancelText="取消"
						disabled={readOnly || blocking}
						onConfirm={() => void props.onPublish?.(config)}
					>
						<Button
							type="primary"
							loading={props.publishing}
							disabled={readOnly || blocking}
						>
							发布
						</Button>
					</Popconfirm>
				) : null}
			</div>
		</div>
	);

	const canvas = (
		<FlowSurface
			config={config}
			issues={designer.issues}
			height={compact ? 460 : 620}
			readOnly={readOnly}
			fitViewNonce={fitViewNonce}
			onSelectNode={readOnly ? undefined : designer.select}
			onSelectEdge={readOnly ? undefined : designer.selectEdge}
			onMoveNode={readOnly ? undefined : designer.moveNode}
			onConnectNodes={readOnly ? undefined : designer.connect}
			onAddAfterNode={(nodeId, kind) => designer.addNode(kind, nodeId)}
			onAddBranch={(nodeId, kind) => designer.addBranch(kind, nodeId)}
			onAddNodeAt={(position, kind) => designer.addNodeAt(position, kind)}
			onInsertOnEdge={(edgeId, kind) => designer.insertOnEdge(edgeId, kind)}
			onRemoveNode={(nodeId) => designer.removeNode(nodeId)}
			onRemoveEdge={designer.removeEdge}
			onAutoLayout={() => {
				designer.replaceConfig(autoLayoutFlow(config));
				setFitViewNonce((nonce) => nonce + 1);
			}}
			canRemoveNode={designer.canRemove}
		/>
	);

	const inspector = (
		<NodeInspector
			node={designer.selectedNode}
			fields={props.subjectFields}
			directory={props.directory}
			outgoingEdges={designer.outgoingEdges}
			upstreamNodes={
				designer.selectedId
					? listUpstreamNodes(config, designer.selectedId)
					: []
			}
			readOnly={readOnly}
			canRemove={
				designer.selectedNode
					? designer.canRemove(designer.selectedNode.id)
					: undefined
			}
			onUpdate={designer.updateNode}
			onRemove={() => {
				if (designer.selectedId) designer.removeNode(designer.selectedId);
			}}
			onUpdateEdge={designer.updateEdge}
			onRemoveEdge={designer.removeEdge}
			onPreviewApprovers={props.onPreviewApprovers}
		/>
	);

	const edgeInspector = (
		<EdgeInspector
			edge={designer.selectedEdge}
			readOnly={readOnly}
			onUpdate={designer.updateEdge}
			onRemove={designer.removeEdge}
		/>
	);

	const rightPanel = (
		<div
			style={{
				height: "100%",
				minHeight: 0,
				display: "flex",
				flexDirection: "column",
				overflow: "hidden",
			}}
		>
			<Tabs
				size="small"
				activeKey={rightTab}
				onChange={setRightTab}
				style={{ height: "100%", minHeight: 0 }}
				styles={{
					root: {
						height: "100%",
						minHeight: 0,
						display: "flex",
						flexDirection: "column",
						overflow: "hidden",
					},
					body: {
						height: "100%",
						minHeight: 0,
						display: "flex",
						flexDirection: "column",
						overflow: "hidden",
					},
					content: {
						height: "100%",
						minHeight: 0,
						flex: "1 1 auto",
						overflow: "hidden",
					},
				}}
				tabBarStyle={{
					marginBottom: 0,
					paddingInline: 12,
					background: token.colorBgContainer,
					borderBottom: `1px solid ${token.colorBorderSecondary}`,
					flexShrink: 0,
				}}
				items={[
					{
						key: "node",
						label: designer.selectedEdge ? "连线配置" : "节点配置",
						children: (
							<ScrollPane>
								{designer.selectedEdge ? edgeInspector : inspector}
							</ScrollPane>
						),
					},
					{
						key: "ai",
						label: props.ai?.canUse ? (
							<span
								style={{
									display: "inline-flex",
									alignItems: "center",
									paddingInline: 12,
									fontWeight: 500,
									backgroundImage: AI_GRADIENT,
									WebkitBackgroundClip: "text",
									backgroundClip: "text",
									color: "transparent",
									WebkitTextFillColor: "transparent",
								}}
							>
								AI
							</span>
						) : (
							"AI"
						),
						children: (
							<div
								style={{
									height: "100%",
									minHeight: 0,
									display: "flex",
									flexDirection: "column",
								}}
							>
								<DesignerAiPanel
									controller={aiController}
									selectedNodeId={designer.selectedId}
									readOnly={readOnly}
									onApply={(operations) => applyPatch(operations)}
								/>
							</div>
						),
					},
				]}
			/>
		</div>
	);

	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				height: "100%",
				width: "100%",
				background: token.colorBgLayout,
			}}
		>
			{header}
			{blocking ? (
				<Alert
					banner
					type="warning"
					showIcon
					message="流程尚未通过校验，发布按钮已禁用；保存草稿不受影响。"
				/>
			) : null}
			<div style={{ display: "flex", flex: "1 1 auto", minHeight: 0 }}>
				<main style={{ minWidth: 0, flex: "1 1 auto" }}>{canvas}</main>
				{compact ? null : (
					<aside
						style={{
							width: 380,
							flexShrink: 0,
							overflow: "hidden",
							borderLeft: `1px solid ${token.colorBorderSecondary}`,
							background: token.colorBgContainer,
						}}
					>
						{rightPanel}
					</aside>
				)}
			</div>

			<Drawer
				open={
					compact &&
					(panelOpen ||
						designer.selectedId !== null ||
						designer.selectedEdgeId !== null)
				}
				onClose={() => {
					setPanelOpen(false);
					designer.select(null);
					designer.selectEdge(null);
				}}
				placement="right"
				size={400}
				title={
					designer.selectedEdge
						? "连线配置"
						: (designer.selectedNode?.name ?? "节点配置")
				}
			>
				{rightPanel}
			</Drawer>

			<Modal
				open={jsonOpen}
				onCancel={() => setJsonOpen(false)}
				footer={null}
				width={720}
				title="流程 JSON"
			>
				<pre
					style={{
						maxHeight: "60vh",
						overflow: "auto",
						padding: 12,
						fontSize: 12,
						background: token.colorFillQuaternary,
					}}
				>
					{JSON.stringify(config, null, 2)}
				</pre>
			</Modal>
		</div>
	);
}
