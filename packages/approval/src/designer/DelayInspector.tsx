/**
 * 延时节点的属性分区：等待时长 / 截止表达式与口径
 */

import { Divider, Input, InputNumber, Select } from "antd";
import {
	CALENDAR_MODE_LABELS,
	CALENDAR_MODES,
	type DelayNode,
	FLOW_LIMITS,
	type FlowNode,
} from "../schema";

export interface DelayInspectorProps {
	node: DelayNode;
	readOnly?: boolean;
	patch: (next: Partial<FlowNode>) => void;
}

export function DelayInspector({ node, readOnly, patch }: DelayInspectorProps) {
	return (
		<>
			<Divider size="small">等待</Divider>
			<InputNumber
				min={1}
				max={FLOW_LIMITS.maxDueHours}
				value={node.hours}
				disabled={readOnly || Boolean(node.until)}
				addonAfter="小时"
				style={{ width: "100%" }}
				onChange={(hours) =>
					patch({ hours: hours ?? undefined } as Partial<DelayNode>)
				}
			/>
			<Input
				value={node.until ?? ""}
				disabled={readOnly || Boolean(node.hours)}
				placeholder="或填写截止表达式，如 DATEADD(NOW(), 2) 组合出的时间"
				onChange={(event) =>
					patch({
						until: event.target.value || undefined,
					} as Partial<DelayNode>)
				}
			/>
			<Select
				style={{ width: "100%" }}
				value={node.calendar ?? "natural"}
				disabled={readOnly}
				options={CALENDAR_MODES.map((mode) => ({
					value: mode,
					label: CALENDAR_MODE_LABELS[mode],
				}))}
				onChange={(calendar) => patch({ calendar } as Partial<DelayNode>)}
			/>
		</>
	);
}
