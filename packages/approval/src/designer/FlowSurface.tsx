/**
 * 流程图表面（xyflow）：设计器画布与只读进度图共用同一套节点渲染
 *
 * 本文件含 CSS 副作用与浏览器 API，只能经 `/designer` 子路径动态引入（宿主 ClientOnly）。
 * 设计态节点 / 连线 / 画布空白均通过右键菜单操作，节点卡片本身只做展示。
 */

import {
	AimOutlined,
	ApartmentOutlined,
	BranchesOutlined,
	DeleteOutlined,
	EditOutlined,
	PlusOutlined,
	SettingOutlined,
} from "@ant-design/icons";
import {
	addEdge,
	Background,
	type Connection,
	Controls,
	MarkerType,
	MiniMap,
	ReactFlow,
	type ReactFlowInstance,
	useEdgesState,
	useNodesInitialized,
	useNodesState,
	useReactFlow,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Menu, type MenuProps, theme } from "antd";
import {
	type MouseEvent as ReactMouseEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import type {
	ApprovalFlowConfig,
	FlowIssue,
	FlowNodeKind,
	FlowPoint,
	FlowProgress,
} from "../schema";
import type { ApprovalCanvasNode } from "./FlowNodeCard";
import { FlowNodeCard } from "./FlowNodeCard";
import {
	type ApprovalCanvasEdge,
	issueMarksByTarget,
	toCanvasGraph,
} from "./flow-canvas-graph";
import { addKindItems, kindFromKey } from "./node-kinds";

export type {
	ApprovalCanvasNode,
	ApprovalCanvasNodeData,
} from "./FlowNodeCard";
export type { ApprovalCanvasEdge } from "./flow-canvas-graph";
export { toCanvasGraph } from "./flow-canvas-graph";

const nodeTypes = { approval: FlowNodeCard };

/** 画布表面 */
export interface FlowSurfaceProps {
	config: ApprovalFlowConfig;
	progress?: FlowProgress;
	/** 校验问题：节点/连线上标红或标橙，悬停节点图标可看原因 */
	issues?: readonly FlowIssue[];
	readOnly?: boolean;
	height: number;
	showMiniMap?: boolean;
	showControls?: boolean;
	/** 递增时画布重新 fitView（自动布局后调用） */
	fitViewNonce?: number;
	onSelectNode?: (nodeId: string | null) => void;
	/** 选中连线：右侧面板切换为连线配置 */
	onSelectEdge?: (edgeId: string | null) => void;
	onMoveNode?: (nodeId: string, position: { x: number; y: number }) => void;
	onConnectNodes?: (source: string, target: string) => void;
	/** 节点右键「添加下级节点」：在该节点之后插入 */
	onAddAfterNode?: (nodeId: string, kind: FlowNodeKind) => void;
	/** 节点右键：新增并行分支（新建节点 + 出边，选中连线供配条件） */
	onAddBranch?: (nodeId: string, kind: FlowNodeKind) => void;
	/** 画布空白右键：在指定坐标添加 */
	onAddNodeAt?: (position: FlowPoint, kind: FlowNodeKind) => void;
	/** 连线右键：拆边插入 */
	onInsertOnEdge?: (edgeId: string, kind: FlowNodeKind) => void;
	onRemoveNode?: (nodeId: string) => void;
	onRemoveEdge?: (edgeId: string) => void;
	onAutoLayout?: () => void;
	/** 覆盖菜单里的删除可用性（开始节点与最后一个结束节点不可删） */
	canRemoveNode?: (nodeId: string) => boolean;
}

type FlowContextMenu =
	| { type: "node"; x: number; y: number; nodeId: string }
	| { type: "edge"; x: number; y: number; edgeId: string }
	| { type: "pane"; x: number; y: number; position: FlowPoint };

/** 右键菜单离屏幕边缘时向内收 */
function clampMenuPosition(
	x: number,
	y: number,
): { left: number; top: number } {
	const width = typeof window === "undefined" ? 0 : window.innerWidth;
	const height = typeof window === "undefined" ? 0 : window.innerHeight;
	return {
		left: Math.max(8, Math.min(x, width - 220)),
		top: Math.max(8, Math.min(y, height - 280)),
	};
}

/** 由 antd 容器底色判断明暗，驱动 xyflow 自身的明暗主题变量 */
function isDarkColor(color: string): boolean {
	const value = color.trim();
	const hex = value.replace("#", "");
	if (/^[0-9a-f]{6}$/i.test(hex)) {
		const r = Number.parseInt(hex.slice(0, 2), 16);
		const g = Number.parseInt(hex.slice(2, 4), 16);
		const b = Number.parseInt(hex.slice(4, 6), 16);
		return 0.299 * r + 0.587 * g + 0.114 * b < 128;
	}
	const rgb = value.match(/\d+(\.\d+)?/g);
	if (rgb && rgb.length >= 3) {
		return (
			0.299 * Number(rgb[0]) + 0.587 * Number(rgb[1]) + 0.114 * Number(rgb[2]) <
			128
		);
	}
	return false;
}

/**
 * 只读流程图首次测量完成后自动适应视图
 *
 * 懒加载 / 卡片内挂载时容器尺寸晚于 ReactFlow 初始化，仅靠 fitView 属性会缩在左上角；
 * 等节点尺寸就绪后再 fit 一次，进度图与填写页预览都能居中铺满。
 */
function AutoFitView({ enabled }: { enabled: boolean }) {
	const nodesInitialized = useNodesInitialized();
	const { fitView } = useReactFlow();
	useEffect(() => {
		if (!enabled || !nodesInitialized) return;
		// 节点尺寸刚就绪时 fitView 仍可能读到旧尺寸，延后一拍让测量结果落定
		const timer = window.setTimeout(() => {
			fitView({ duration: 0, padding: "8%" });
		}, 60);
		return () => window.clearTimeout(timer);
	}, [enabled, nodesInitialized, fitView]);
	return null;
}

export function FlowSurface({
	config,
	progress,
	issues,
	readOnly = false,
	height,
	showMiniMap = false,
	showControls = true,
	fitViewNonce = 0,
	onSelectNode,
	onSelectEdge,
	onMoveNode,
	onConnectNodes,
	onAddAfterNode,
	onAddBranch,
	onAddNodeAt,
	onInsertOnEdge,
	onRemoveNode,
	onRemoveEdge,
	onAutoLayout,
	canRemoveNode,
}: FlowSurfaceProps) {
	const { token } = theme.useToken();
	const dark = isDarkColor(token.colorBgContainer);
	const issueMarks = useMemo(() => issueMarksByTarget(issues ?? []), [issues]);
	// 并行分支配色：同一配对组同色。只用非状态色——colorError / colorWarning
	// 已被校验 issue 的描边占用，分支染红会被误读成「这条分支有问题」
	const branchColors = useMemo(
		() => [
			token.colorPrimary,
			token.colorInfo,
			token.colorSuccess,
			token.colorPrimaryHover,
			token.colorInfoHover,
		],
		[
			token.colorPrimary,
			token.colorInfo,
			token.colorSuccess,
			token.colorPrimaryHover,
			token.colorInfoHover,
		],
	);
	const graph = useMemo(() => {
		const base = toCanvasGraph(config, progress, issueMarks, {
			branchColors,
		});
		return {
			nodes: base.nodes,
			edges: base.edges.map((edge) => {
				const mark = issueMarks.edges.get(edge.id);
				if (!mark) return edge;
				const color =
					mark.severity === "error" ? token.colorError : token.colorWarning;
				return {
					...edge,
					style: {
						...edge.style,
						stroke: color,
						strokeWidth: 2,
						strokeDasharray: mark.severity === "warn" ? "6 4" : undefined,
					},
					markerEnd: { type: MarkerType.ArrowClosed, color },
					labelStyle: { fontSize: 11, color },
				};
			}),
		};
	}, [
		config,
		progress,
		issueMarks,
		branchColors,
		token.colorError,
		token.colorWarning,
	]);
	const [nodes, setNodes, onNodesChange] = useNodesState<ApprovalCanvasNode>(
		graph.nodes,
	);
	const [edges, setEdges, onEdgesChange] = useEdgesState<ApprovalCanvasEdge>(
		graph.edges,
	);
	// 选中网关时高亮它所属配对组的分支连线，便于核对分支是否都连到汇合
	const activePairId = useMemo(() => {
		const selected = nodes.find((node) => node.selected);
		const node = selected
			? config.nodes.find((item) => item.id === selected.id)
			: undefined;
		return node?.kind === "gateway" ? node.pairId : undefined;
	}, [nodes, config.nodes]);
	const displayEdges = useMemo(() => {
		if (!activePairId) return edges;
		return edges.map((edge) => {
			const pairId = (edge.data as { pairId?: string } | undefined)?.pairId;
			if (pairId !== activePairId) return edge;
			return {
				...edge,
				animated: true,
				style: { ...edge.style, strokeWidth: 3 },
			};
		});
	}, [edges, activePairId]);

	const [menu, setMenu] = useState<FlowContextMenu | null>(null);
	const instanceRef = useRef<ReactFlowInstance<
		ApprovalCanvasNode,
		ApprovalCanvasEdge
	> | null>(null);

	// 点菜单外任意处或按 Esc 关闭；捕获阶段监听，右键换目标时新菜单仍能接上
	useEffect(() => {
		if (!menu) return;
		const handlePointer = (event: MouseEvent): void => {
			const target = event.target as Element | null;
			// 子菜单由 antd 挂到 body，不能只判断菜单容器
			if (target?.closest(".ant-menu")) return;
			setMenu(null);
		};
		const handleKey = (event: KeyboardEvent): void => {
			if (event.key === "Escape") setMenu(null);
		};
		window.addEventListener("mousedown", handlePointer, true);
		window.addEventListener("keydown", handleKey);
		return () => {
			window.removeEventListener("mousedown", handlePointer, true);
			window.removeEventListener("keydown", handleKey);
		};
	}, [menu]);

	useEffect(() => {
		setNodes(graph.nodes);
		setEdges(graph.edges);
	}, [graph, setNodes, setEdges]);

	useEffect(() => {
		if (!fitViewNonce) return;
		instanceRef.current?.fitView({ duration: 200 });
	}, [fitViewNonce]);

	const handleConnect = (connection: Connection): void => {
		if (readOnly || !connection.source || !connection.target) return;
		onConnectNodes?.(connection.source, connection.target);
		setEdges((current) =>
			addEdge({ ...connection, id: `preview_${Date.now()}` }, current),
		);
	};

	const handleNodeContextMenu = (
		event: ReactMouseEvent,
		node: ApprovalCanvasNode,
	): void => {
		if (readOnly) return;
		event.preventDefault();
		setMenu({
			type: "node",
			x: event.clientX,
			y: event.clientY,
			nodeId: node.id,
		});
	};

	const handleEdgeContextMenu = (
		event: ReactMouseEvent,
		edge: ApprovalCanvasEdge,
	): void => {
		if (readOnly) return;
		event.preventDefault();
		setMenu({
			type: "edge",
			x: event.clientX,
			y: event.clientY,
			edgeId: edge.id,
		});
	};

	const handlePaneContextMenu = (event: ReactMouseEvent | MouseEvent): void => {
		if (readOnly) return;
		event.preventDefault();
		const position = instanceRef.current?.screenToFlowPosition({
			x: event.clientX,
			y: event.clientY,
		}) ?? { x: event.clientX, y: event.clientY };
		setMenu({ type: "pane", x: event.clientX, y: event.clientY, position });
	};

	const menuNode =
		menu?.type === "node"
			? config.nodes.find((node) => node.id === menu.nodeId)
			: undefined;
	const menuEdge =
		menu?.type === "edge"
			? config.edges.find((edge) => edge.id === menu.edgeId)
			: undefined;

	const menuItems: MenuProps["items"] = (() => {
		if (menu?.type === "node" && menuNode) {
			const removable = canRemoveNode ? canRemoveNode(menuNode.id) : true;
			return [
				{
					key: "add",
					label: "添加下级节点",
					icon: <PlusOutlined />,
					disabled: menuNode.kind === "end",
					children: addKindItems("addAfter"),
				},
				{
					key: "branch",
					label: "添加分支",
					icon: <BranchesOutlined />,
					disabled: menuNode.kind === "end",
					children: addKindItems("branch"),
				},
				{ key: "edit", label: "编辑节点", icon: <EditOutlined /> },
				{ type: "divider" },
				{
					key: "delete",
					label: "删除节点",
					icon: <DeleteOutlined />,
					danger: true,
					disabled: !removable,
				},
			];
		}
		if (menu?.type === "edge" && menuEdge) {
			return [
				{
					key: "insert",
					label: "插入节点",
					icon: <PlusOutlined />,
					children: addKindItems("insert"),
				},
				{ key: "settings", label: "连线设置", icon: <SettingOutlined /> },
				{ type: "divider" },
				{
					key: "delete",
					label: "删除连线",
					icon: <DeleteOutlined />,
					danger: true,
				},
			];
		}
		return [
			{
				key: "add",
				label: "添加节点",
				icon: <PlusOutlined />,
				children: addKindItems("addAt"),
			},
			{ key: "layout", label: "自动布局", icon: <ApartmentOutlined /> },
			{ key: "fit", label: "适应视图", icon: <AimOutlined /> },
		];
	})();

	const handleMenuClick: MenuProps["onClick"] = ({ key }) => {
		const current = menu;
		setMenu(null);
		if (!current) return;
		if (current.type === "node") {
			if (key === "edit") onSelectNode?.(current.nodeId);
			else if (key === "delete") onRemoveNode?.(current.nodeId);
			else if (key.startsWith("branch:")) {
				const kind = kindFromKey(key);
				if (kind) onAddBranch?.(current.nodeId, kind);
			} else {
				const kind = kindFromKey(key);
				if (kind) onAddAfterNode?.(current.nodeId, kind);
			}
			return;
		}
		if (current.type === "edge") {
			if (key === "settings") onSelectEdge?.(current.edgeId);
			else if (key === "delete") onRemoveEdge?.(current.edgeId);
			else {
				const kind = kindFromKey(key);
				if (kind) onInsertOnEdge?.(current.edgeId, kind);
			}
			return;
		}
		if (key === "layout") onAutoLayout?.();
		else if (key === "fit") instanceRef.current?.fitView({ duration: 200 });
		else {
			const kind = kindFromKey(key);
			if (kind) onAddNodeAt?.(current.position, kind);
		}
	};

	const menuPosition = menu ? clampMenuPosition(menu.x, menu.y) : null;

	return (
		<div style={{ height }} className="w-full">
			<ReactFlow
				nodes={nodes}
				edges={displayEdges}
				nodeTypes={nodeTypes}
				forceColorMode={dark ? "dark" : "light"}
				onInit={(instance) => {
					instanceRef.current = instance;
				}}
				onNodesChange={onNodesChange}
				onEdgesChange={readOnly ? undefined : onEdgesChange}
				onConnect={readOnly ? undefined : handleConnect}
				onNodeClick={(_event, node) => {
					onSelectEdge?.(null);
					onSelectNode?.(node.id);
				}}
				onEdgeClick={(_event, edge) => onSelectEdge?.(edge.id)}
				onPaneClick={() => {
					setMenu(null);
					onSelectEdge?.(null);
					onSelectNode?.(null);
				}}
				onNodeDragStop={(_event, node) => onMoveNode?.(node.id, node.position)}
				onNodeContextMenu={readOnly ? undefined : handleNodeContextMenu}
				onEdgeContextMenu={readOnly ? undefined : handleEdgeContextMenu}
				onPaneContextMenu={readOnly ? undefined : handlePaneContextMenu}
				nodesDraggable={!readOnly}
				nodesConnectable={!readOnly}
				edgesFocusable={!readOnly}
				fitView
				proOptions={{ hideAttribution: true }}
			>
				<AutoFitView enabled={readOnly} />
				<Background gap={16} color={token.colorBorder} />
				{showControls ? <Controls showInteractive={false} /> : null}
				{showMiniMap ? <MiniMap pannable zoomable /> : null}
			</ReactFlow>

			{menu && menuPosition ? (
				<div
					style={{
						position: "fixed",
						left: menuPosition.left,
						top: menuPosition.top,
						zIndex: token.zIndexPopupBase,
						background: token.colorBgElevated,
						boxShadow: token.boxShadowSecondary,
						border: `1px solid ${token.colorBorderSecondary}`,
					}}
					onContextMenu={(event) => event.preventDefault()}
				>
					<Menu
						items={menuItems}
						onClick={handleMenuClick}
						selectable={false}
						style={{ minWidth: 180 }}
					/>
				</div>
			) : null}
		</div>
	);
}
