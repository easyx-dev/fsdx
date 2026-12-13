/**
 * 节点属性面板：按节点类型门控显示配置项
 *
 * 控件默认单列全宽（升级链的「时长 + 动作 + 删除」是一行复合控件，属例外）；
 * 分节用 antd Divider 而非自定义横幅；全部颜色/间距走 antd token。
 */

import { Alert, Button, Divider, Input, Space, Typography } from "antd";
import { useState } from "react";
import {
	type ApprovalFlowConfig,
	type ApproveNode,
	FLOW_NODE_LABELS,
	type FlowEscalationLevel,
	type FlowFieldDescriptor,
	type FlowNode,
} from "../schema";
import { ApproveInspector } from "./ApproveInspector";
import { ApproverEditor } from "./ApproverEditor";
import { DelayInspector } from "./DelayInspector";
import { EdgeFields } from "./EdgeFields";
import { GatewayInspector } from "./GatewayInspector";
import type { ApprovalDirectory } from "./types";

export interface NodeInspectorProps {
	node: FlowNode | null;
	fields: readonly FlowFieldDescriptor[];
	directory: ApprovalDirectory;
	outgoingEdges: ApprovalFlowConfig["edges"];
	/** 可回退的上游节点（不含开始/结束），由宿主按图结构算出 */
	upstreamNodes?: ReadonlyArray<{ id: string; name: string }>;
	readOnly?: boolean;
	/** 当前节点能否删除（开始节点与最后一个结束节点不可删） */
	canRemove?: boolean;
	onUpdate: (node: FlowNode) => void;
	onRemove: () => void;
	onUpdateEdge: (
		edgeId: string,
		patch: Partial<ApprovalFlowConfig["edges"][number]>,
	) => void;
	onRemoveEdge: (edgeId: string) => void;
	onPreviewApprovers?: (
		nodeId: string,
	) => Promise<{ userIds: string[]; names: string[]; externalIds: string[] }>;
}

export function NodeInspector(props: NodeInspectorProps) {
	const { node, fields, directory, outgoingEdges, readOnly } = props;
	const upstreamNodes = props.upstreamNodes ?? [];
	const [preview, setPreview] = useState<string | null>(null);

	if (!node) {
		return (
			<div className="p-4">
				<Typography.Text type="secondary">
					在画布中选择一个节点开始配置；点击空白处取消选择。
				</Typography.Text>
			</div>
		);
	}

	const patch = (next: Partial<FlowNode>): void => {
		props.onUpdate({ ...node, ...next } as FlowNode);
	};

	const updateEscalation = (
		index: number,
		next: Partial<FlowEscalationLevel>,
	): void => {
		if (node.kind !== "approve") return;
		const list = [...(node.escalation ?? [])];
		list[index] = { ...list[index], ...next };
		patch({ escalation: list } as Partial<ApproveNode>);
	};

	const removeEscalation = (index: number): void => {
		if (node.kind !== "approve") return;
		const list = (node.escalation ?? []).filter((_, i) => i !== index);
		patch({
			escalation: list.length > 0 ? list : undefined,
		} as Partial<ApproveNode>);
	};

	const previewApprovers = async (): Promise<void> => {
		if (!props.onPreviewApprovers) return;
		try {
			const result = await props.onPreviewApprovers(node.id);
			const parts = [
				...result.names,
				...result.externalIds.map((id) => `外部：${id}`),
			];
			setPreview(parts.length > 0 ? parts.join("、") : "未解析到审批人");
		} catch (error) {
			setPreview(error instanceof Error ? error.message : "解析失败");
		}
	};

	return (
		<div className="flex flex-col gap-3 p-4">
			<Typography.Text strong>{FLOW_NODE_LABELS[node.kind]}</Typography.Text>
			<div>
				<Typography.Text type="secondary" className="text-[12px]">
					节点名称
				</Typography.Text>
				<Input
					value={node.name ?? ""}
					disabled={readOnly}
					maxLength={50}
					onChange={(event) => patch({ name: event.target.value || node.id })}
				/>
			</div>

			{node.kind === "approve" ? (
				<ApproveInspector
					node={node}
					fields={fields}
					directory={directory}
					readOnly={readOnly}
					upstreamNodes={upstreamNodes}
					preview={preview}
					onRequestPreview={() => void previewApprovers()}
					patch={patch}
					updateEscalation={updateEscalation}
					removeEscalation={removeEscalation}
				/>
			) : null}

			{node.kind === "cc" ? (
				<>
					<Divider size="small">抄送人</Divider>
					<ApproverEditor
						label="抄送人"
						rules={node.recipients}
						fields={fields}
						directory={directory}
						disabled={readOnly}
						onChange={(recipients) =>
							patch({ recipients } as Partial<FlowNode>)
						}
					/>
				</>
			) : null}

			{node.kind === "auto" ? (
				<>
					<Divider size="small">进入条件</Divider>
					<Input
						value={node.condition ?? ""}
						disabled={readOnly}
						placeholder="如 amount <= 1000"
						onChange={(event) =>
							patch({
								condition: event.target.value || undefined,
							} as Partial<FlowNode>)
						}
					/>
					<Alert
						type="info"
						showIcon
						message="条件命中则记一条自动通过记录并继续；不命中则跳过该节点。"
					/>
				</>
			) : null}

			{node.kind === "gateway" ? (
				<GatewayInspector node={node} readOnly={readOnly} patch={patch} />
			) : null}

			{node.kind === "delay" ? (
				<DelayInspector node={node} readOnly={readOnly} patch={patch} />
			) : null}

			<Divider size="small">出边条件</Divider>
			{outgoingEdges.length === 0 ? (
				<Typography.Text type="secondary" className="text-[12px]">
					{node.kind === "end"
						? "结束节点没有出边"
						: "尚未连线：从节点右侧拖到目标节点，或右键节点选「添加下级节点」"}
				</Typography.Text>
			) : (
				<Space orientation="vertical" size={8} className="w-full">
					{outgoingEdges.map((edge) => (
						<div
							key={edge.id}
							className="flex flex-col gap-1 rounded border p-2"
						>
							<Typography.Text type="secondary" className="text-[12px]">
								→ {edge.target}
							</Typography.Text>
							<EdgeFields
								edge={edge}
								readOnly={readOnly}
								onChange={(patch) => props.onUpdateEdge(edge.id, patch)}
								onRemove={() => props.onRemoveEdge(edge.id)}
							/>
						</div>
					))}
				</Space>
			)}

			{node.kind !== "start" ? (
				<Button
					danger
					block
					disabled={readOnly || props.canRemove === false}
					onClick={props.onRemove}
				>
					{props.canRemove === false ? "流程必须保留一个结束节点" : "删除节点"}
				</Button>
			) : null}
		</div>
	);
}
