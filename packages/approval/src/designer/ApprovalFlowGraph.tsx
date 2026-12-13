/**
 * 只读流程图：详情页/打印用的进度视图
 *
 * 与设计器共用节点渲染；进度着色来自实例的 nodeRuns（完成/当前/跳过/驳回）。
 */

import { Empty } from "antd";
import { FlowSurface } from "./FlowSurface";
import type { ApprovalFlowGraphProps } from "./types";

export function ApprovalFlowGraph({
	config,
	progress,
	height = 320,
	controls = true,
}: ApprovalFlowGraphProps) {
	if (config.nodes.length === 0) {
		return (
			<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无流程" />
		);
	}
	return (
		<FlowSurface
			config={config}
			progress={progress}
			readOnly
			height={height}
			showControls={controls}
		/>
	);
}
