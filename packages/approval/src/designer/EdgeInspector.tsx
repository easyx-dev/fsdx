/**
 * 连线属性面板：选中连线后右侧展示条件、兜底与优先级
 *
 * 与节点面板共用 ScrollPane 外框；空选中时由调用方决定回退到节点面板。
 */

import { Divider, Empty, Typography } from "antd";
import type { FlowEdge } from "../schema";
import { EdgeFields } from "./EdgeFields";

export interface EdgeInspectorProps {
	edge: FlowEdge | null;
	readOnly?: boolean;
	onUpdate: (edgeId: string, patch: Partial<FlowEdge>) => void;
	onRemove: (edgeId: string) => void;
}

export function EdgeInspector({
	edge,
	readOnly,
	onUpdate,
	onRemove,
}: EdgeInspectorProps) {
	if (!edge) {
		return (
			<div className="p-4">
				<Empty
					image={Empty.PRESENTED_IMAGE_SIMPLE}
					description="在画布中选择一条连线开始配置"
				/>
			</div>
		);
	}

	return (
		<div className="flex flex-col gap-3 p-4">
			<Typography.Text strong>连线配置</Typography.Text>
			<Typography.Text type="secondary" className="text-[12px]">
				{edge.source} → {edge.target}
			</Typography.Text>

			<Divider size="small">条件</Divider>
			<EdgeFields
				edge={edge}
				readOnly={readOnly}
				onChange={(patch) => onUpdate(edge.id, patch)}
				onRemove={() => onRemove(edge.id)}
			/>
			<Typography.Text type="secondary" className="text-[12px]">
				条件命中才走这条线；兜底边在其它条件都不满足时生效。
			</Typography.Text>
		</div>
	);
}
