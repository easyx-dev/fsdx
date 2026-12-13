/**
 * 编排器状态：单一 config + 选中节点 + 实时校验
 *
 * 与表单设计器同构：所有编辑都经 commit 写回，宿主拿到的是完整 config；
 * 校验问题随每次变更重算，保存与发布门禁由宿主决定。
 * 编辑一律基于 configRef 的最新值构建下一次 config，避免同帧内连续操作（删节点后立刻拖动）读到旧闭包。
 */

import { useCallback, useMemo, useRef, useState } from "react";
import {
	type ApprovalFlowConfig,
	type FlowFieldDescriptor,
	type FlowIssue,
	type FlowNode,
	type FlowNodeKind,
	type FlowPoint,
	validateFlow,
} from "../schema";
import {
	addBranch as addBranchToConfig,
	canRemoveNode,
	createNode,
	insertNodeAfter,
	insertNodeOnEdge,
	nextNodeId,
} from "./graph-ops";

export interface UseApprovalDesignerInput {
	config: ApprovalFlowConfig;
	fields: readonly FlowFieldDescriptor[];
	onChange: (config: ApprovalFlowConfig) => void;
	onIssuesChange?: (issues: readonly FlowIssue[]) => void;
}

export function useApprovalDesigner(input: UseApprovalDesignerInput) {
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
	const configRef = useRef(input.config);
	configRef.current = input.config;

	const issues = useMemo(
		() => validateFlow(input.config, { fields: input.fields }),
		[input.config, input.fields],
	);

	const commit = useCallback(
		(next: ApprovalFlowConfig) => {
			// 同步推进 ref，保证同一事件循环内的后续编辑基于最新 config
			configRef.current = next;
			input.onChange(next);
			input.onIssuesChange?.(validateFlow(next, { fields: input.fields }));
		},
		[input],
	);

	const select = useCallback((id: string | null) => {
		setSelectedId(id);
		setSelectedEdgeId(null);
	}, []);

	/** 选中连线：右侧面板改为连线配置 */
	const selectEdge = useCallback((edgeId: string | null) => {
		setSelectedEdgeId(edgeId);
		if (edgeId) setSelectedId(null);
	}, []);

	const updateNode = useCallback(
		(node: FlowNode) => {
			const current = configRef.current;
			commit({
				...current,
				nodes: current.nodes.map((item) => (item.id === node.id ? node : item)),
			});
		},
		[commit],
	);

	const moveNode = useCallback(
		(id: string, position: FlowPoint) => {
			const current = configRef.current;
			commit({
				...current,
				nodes: current.nodes.map((item) =>
					item.id === id ? { ...item, position } : item,
				),
			});
		},
		[commit],
	);

	const removeNode = useCallback(
		(id: string) => {
			const current = configRef.current;
			if (!canRemoveNode(current, id)) return;
			commit({
				...current,
				nodes: current.nodes.filter((item) => item.id !== id),
				edges: current.edges.filter(
					(edge) => edge.source !== id && edge.target !== id,
				),
			});
			if (selectedId === id) setSelectedId(null);
			if (
				selectedEdgeId &&
				current.edges.some(
					(edge) =>
						edge.id === selectedEdgeId &&
						(edge.source === id || edge.target === id),
				)
			) {
				setSelectedEdgeId(null);
			}
		},
		[commit, selectedId, selectedEdgeId],
	);

	const addNode = useCallback(
		(kind: FlowNodeKind, afterId?: string | null) => {
			const current = configRef.current;
			const anchorId =
				afterId ??
				current.nodes.find((node) => node.kind === "start")?.id ??
				current.nodes[0]?.id ??
				"";
			const result = insertNodeAfter(current, kind, anchorId);
			commit(result.config);
			setSelectedId(result.nodeId);
			setSelectedEdgeId(null);
		},
		[commit],
	);

	/** 画布空白处加节点：不连线，由用户自行接到上游 */
	const addNodeAt = useCallback(
		(position: FlowPoint, kind: FlowNodeKind) => {
			const current = configRef.current;
			const id = nextNodeId(current, kind);
			commit({
				...current,
				nodes: [...current.nodes, createNode(kind, id, position)],
			});
			setSelectedId(id);
			setSelectedEdgeId(null);
		},
		[commit],
	);

	const insertOnEdge = useCallback(
		(edgeId: string, kind: FlowNodeKind) => {
			const result = insertNodeOnEdge(configRef.current, edgeId, kind);
			if (!result) return;
			commit(result.config);
			setSelectedId(result.nodeId);
			setSelectedEdgeId(null);
		},
		[commit],
	);

	/** 从节点新增并行分支：选中新连线，方便立即配置条件/兜底 */
	const addBranch = useCallback(
		(kind: FlowNodeKind, anchorId: string) => {
			const result = addBranchToConfig(configRef.current, anchorId, kind);
			if (!result) return;
			commit(result.config);
			setSelectedId(null);
			setSelectedEdgeId(result.edgeId);
		},
		[commit],
	);

	const connect = useCallback(
		(source: string, target: string) => {
			const current = configRef.current;
			if (source === target) return;
			if (
				current.edges.some(
					(edge) => edge.source === source && edge.target === target,
				)
			) {
				return;
			}
			const id = `edge_${source}_${target}_${current.edges.length + 1}`;
			commit({
				...current,
				edges: [...current.edges, { id, source, target }],
			});
		},
		[commit],
	);

	const updateEdge = useCallback(
		(edgeId: string, patch: Partial<ApprovalFlowConfig["edges"][number]>) => {
			const current = configRef.current;
			commit({
				...current,
				edges: current.edges.map((edge) =>
					edge.id === edgeId ? { ...edge, ...patch } : edge,
				),
			});
		},
		[commit],
	);

	const removeEdge = useCallback(
		(edgeId: string) => {
			const current = configRef.current;
			commit({
				...current,
				edges: current.edges.filter((edge) => edge.id !== edgeId),
			});
			if (selectedEdgeId === edgeId) setSelectedEdgeId(null);
		},
		[commit, selectedEdgeId],
	);

	const replaceConfig = useCallback(
		(next: ApprovalFlowConfig) => {
			commit(next);
		},
		[commit],
	);

	const canRemove = useCallback(
		(id: string) => canRemoveNode(input.config, id),
		[input.config],
	);

	const selectedNode = useMemo(
		() => input.config.nodes.find((node) => node.id === selectedId) ?? null,
		[input.config.nodes, selectedId],
	);

	const selectedEdge = useMemo(
		() =>
			selectedEdgeId
				? (input.config.edges.find((edge) => edge.id === selectedEdgeId) ??
					null)
				: null,
		[input.config.edges, selectedEdgeId],
	);

	const outgoingEdges = useMemo(
		() =>
			selectedId
				? input.config.edges.filter((edge) => edge.source === selectedId)
				: [],
		[input.config.edges, selectedId],
	);

	return {
		config: input.config,
		fields: input.fields,
		issues,
		selectedId,
		selectedNode,
		selectedEdgeId,
		selectedEdge,
		outgoingEdges,
		select,
		selectEdge,
		addNode,
		addNodeAt,
		addBranch,
		updateNode,
		moveNode,
		removeNode,
		connect,
		updateEdge,
		removeEdge,
		insertOnEdge,
		canRemove,
		replaceConfig,
	};
}

export type ApprovalDesignerState = ReturnType<typeof useApprovalDesigner>;
