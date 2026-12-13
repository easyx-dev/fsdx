/**
 * 主体详情区块：按字段清单渲染只读值（支持引用字段的标签映射）
 */

import { Descriptions, Tag, Typography } from "antd";
import { formatFlowValue } from "../schema";
import type { ApprovalDetailSectionsProps } from "./types";

/** 引用字段值 → 标签 */
function renderReference(
	value: unknown,
	refLabels?: Readonly<Record<string, string>>,
): string {
	if (Array.isArray(value)) {
		if (value.length === 0) return "—";
		return value
			.map((item) => refLabels?.[String(item)] ?? formatFlowValue(item))
			.join("、");
	}
	return refLabels?.[String(value)] ?? formatFlowValue(value);
}

export function ApprovalDetailSections({
	fields,
	values,
	refLabels,
	renderValue,
	showEmpty = false,
}: ApprovalDetailSectionsProps) {
	const items = fields
		.map((field) => {
			const value = values[field.key];
			const blank =
				value === null ||
				value === undefined ||
				(typeof value === "string" && value.trim() === "") ||
				(Array.isArray(value) && value.length === 0);
			if (blank && !showEmpty) return null;
			return {
				key: field.key,
				label: field.label,
				children:
					renderValue?.(field, value) ??
					(field.type === "reference"
						? renderReference(value, refLabels)
						: formatFlowValue(value)),
			};
		})
		.filter((item): item is NonNullable<typeof item> => item !== null);

	if (items.length === 0) {
		return <Typography.Text type="secondary">暂无字段</Typography.Text>;
	}

	return (
		<Descriptions
			bordered
			size="small"
			column={2}
			items={items}
			labelStyle={{ width: 140 }}
		/>
	);
}

/** 字段值徽标（列表/卡片内联） */
export function ApprovalFieldTags({
	values,
	labels,
	max = 3,
}: {
	values: readonly string[];
	labels?: Readonly<Record<string, string>>;
	max?: number;
}) {
	const shown = values.slice(0, max);
	const rest = values.length - shown.length;
	return (
		<>
			{shown.map((value) => (
				<Tag key={value}>{labels?.[value] ?? value}</Tag>
			))}
			{rest > 0 ? <Tag>+{rest}</Tag> : null}
		</>
	);
}
