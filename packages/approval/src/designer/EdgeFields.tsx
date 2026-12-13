/**
 * 连线设置控件：条件 / 兜底 / 优先级 / 删除
 *
 * 节点属性面板的出边卡片与画布右键「连线设置」弹窗共用，保证两处口径一致。
 */

import { Button, Input, InputNumber, Space, Switch, Typography } from "antd";
import type { FlowEdge } from "../schema";

export interface EdgeFieldsProps {
	edge: FlowEdge;
	readOnly?: boolean;
	onChange: (patch: Partial<FlowEdge>) => void;
	onRemove?: () => void;
}

export function EdgeFields({
	edge,
	readOnly,
	onChange,
	onRemove,
}: EdgeFieldsProps) {
	return (
		<div className="flex flex-col gap-2">
			<Input
				size="small"
				placeholder="条件（留空=无条件）"
				value={edge.condition ?? ""}
				disabled={readOnly}
				onChange={(event) =>
					onChange({ condition: event.target.value || undefined })
				}
			/>
			<Space size={8} wrap>
				<Space size={4}>
					<Typography.Text className="text-[12px]">兜底边</Typography.Text>
					<Switch
						size="small"
						checked={Boolean(edge.isDefault)}
						disabled={readOnly}
						onChange={(isDefault) => onChange({ isDefault })}
					/>
				</Space>
				<Space size={4}>
					<Typography.Text type="secondary" className="text-[12px]">
						优先级
					</Typography.Text>
					<InputNumber
						size="small"
						min={0}
						max={1000}
						value={edge.priority ?? 0}
						disabled={readOnly}
						onChange={(priority) => onChange({ priority: priority ?? 0 })}
					/>
				</Space>
				{onRemove ? (
					<Button
						size="small"
						type="link"
						danger
						disabled={readOnly}
						onClick={onRemove}
					>
						删除连线
					</Button>
				) : null}
			</Space>
		</div>
	);
}
