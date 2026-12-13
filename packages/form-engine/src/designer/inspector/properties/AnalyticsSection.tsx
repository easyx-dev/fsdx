/**
 * 统计声明：字段能否进统计维度 / 筛选 / 指标
 *
 * 缺省按类型推导（可筛选、可分组），这三项只在需要排除或指定聚合口径时才改动。
 */
import { Select } from "antd";
import {
	AGGREGATIONS,
	isAggregationAllowed,
} from "../../../schema/form.constants";
import type { FormField } from "../../../schema/form.types";
import { SettingRow, SwitchRow } from "../InspectorLayout";

export interface AnalyticsSectionProps {
	field: FormField;
	onPatch: (patch: Partial<FormField>) => void;
}

export function AnalyticsSection(props: AnalyticsSectionProps) {
	const { field, onPatch } = props;
	const analytics = field.analytics ?? {};
	const patchAnalytics = (patch: Partial<typeof analytics>) =>
		onPatch({ analytics: { ...analytics, ...patch } });

	return (
		<div>
			<SwitchRow
				label="不进统计"
				checked={analytics.hidden ?? false}
				onChange={(checked) => patchAnalytics({ hidden: checked })}
			/>
			<SwitchRow
				label="可作为筛选条件"
				checked={analytics.asFilter ?? true}
				onChange={(checked) => patchAnalytics({ asFilter: checked })}
			/>
			<SwitchRow
				label="可作为分组维度"
				checked={analytics.asDimension ?? true}
				onChange={(checked) => patchAnalytics({ asDimension: checked })}
			/>
			<SettingRow
				label="指标聚合"
				hint={
					field.type === "number" || field.type === "money"
						? "留空按字段类型推导"
						: "该字段只支持 count 聚合"
				}
			>
				<Select
					allowClear
					style={{ width: "100%" }}
					placeholder="按类型推导"
					value={analytics.measure}
					options={AGGREGATIONS.filter((agg) =>
						isAggregationAllowed(field.type, agg),
					).map((agg) => ({ value: agg, label: agg }))}
					onChange={(value?: (typeof AGGREGATIONS)[number]) =>
						patchAnalytics({ measure: value })
					}
				/>
			</SettingRow>
		</div>
	);
}
