/**
 * 网关节点的属性分区：模式、方向、配对组与语义说明
 */

import { Alert, Divider, Input, Select, Typography } from "antd";
import {
	type FlowNode,
	GATEWAY_DIRECTION_LABELS,
	GATEWAY_DIRECTIONS,
	GATEWAY_MODE_LABELS,
	GATEWAY_MODES,
	type GatewayNode,
} from "../schema";
import { gatewayNodeName, isDefaultGatewayName } from "./graph-ops";

export interface GatewayInspectorProps {
	node: GatewayNode;
	readOnly?: boolean;
	patch: (next: Partial<FlowNode>) => void;
}

export function GatewayInspector({
	node,
	readOnly,
	patch,
}: GatewayInspectorProps) {
	return (
		<>
			<Divider size="small">网关</Divider>
			<Select
				style={{ width: "100%" }}
				value={node.mode}
				disabled={readOnly}
				options={GATEWAY_MODES.map((mode) => ({
					value: mode,
					label: GATEWAY_MODE_LABELS[mode],
				}))}
				onChange={(mode) =>
					patch({
						mode,
						// 名称还是默认名时跟随模式变化，用户改过名就不再覆盖
						...(isDefaultGatewayName(node)
							? { name: gatewayNodeName(mode, node.direction) }
							: {}),
					} as Partial<GatewayNode>)
				}
			/>
			<Select
				style={{ width: "100%" }}
				value={node.direction}
				disabled={readOnly}
				options={GATEWAY_DIRECTIONS.map((direction) => ({
					value: direction,
					label: GATEWAY_DIRECTION_LABELS[direction],
				}))}
				onChange={(direction) =>
					patch({
						direction,
						...(isDefaultGatewayName(node)
							? { name: gatewayNodeName(node.mode, direction) }
							: {}),
					} as Partial<GatewayNode>)
				}
			/>
			<div>
				<Typography.Text type="secondary" className="text-[12px]">
					配对组（分流与汇合取相同值）
				</Typography.Text>
				<Input
					value={node.pairId}
					disabled={readOnly}
					onChange={(event) =>
						patch({
							pairId: event.target.value || node.id,
						} as Partial<GatewayNode>)
					}
				/>
			</div>
			<Alert
				type="info"
				showIcon
				message="分流会同时激活全部（或命中的）分支；配对汇合收齐后才继续往下走。"
			/>
		</>
	);
}
