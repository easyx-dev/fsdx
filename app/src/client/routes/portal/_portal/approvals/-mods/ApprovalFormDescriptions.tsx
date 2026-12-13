/**
 * 审批单据详情：按表单 schema 生成 Descriptions 明细
 *
 * 审批详情不需要「填写」形态，使用带边框的标签 / 值网格更紧凑易扫读；
 * 分组保留嵌套 Descriptions，子表单逐行展开，变更字段在标签与内容上同时标出。
 */

import { renderReadOnlyText } from "@fsdx/form-engine/antd";
import {
	type FormField,
	type FormSchema,
	resolveFieldStates,
} from "@fsdx/form-engine/schema";
import { DEFAULT_FUNCTION_REGISTRY } from "@fsdx/lib/expression";
import type { DescriptionsProps } from "antd";
import { Descriptions, Empty, Space, Tag, Typography, theme } from "antd";
import { useMemo } from "react";

type Items = NonNullable<DescriptionsProps["items"]>;

export interface ApprovalFormDescriptionsProps {
	schema: FormSchema;
	values: Record<string, unknown>;
	refLabels: Record<string, string>;
	/** 查看者不可见的字段 */
	hiddenKeys: readonly string[];
	/** 本轮发生变更的字段 */
	changedKeys: readonly string[];
}

/** 字段值文本：引用标签 / 选项 / 日期等口径与表单详情一致 */
function valueText(
	field: FormField,
	value: unknown,
	refLabels: Record<string, string>,
): string {
	const text = renderReadOnlyText(field, value, refLabels);
	return text?.trim() ? text : "—";
}

export function ApprovalFormDescriptions({
	schema,
	values,
	refLabels,
	hiddenKeys,
	changedKeys,
}: ApprovalFormDescriptionsProps) {
	const { token } = theme.useToken();
	const hidden = useMemo(() => new Set(hiddenKeys), [hiddenKeys]);
	const changed = useMemo(() => new Set(changedKeys), [changedKeys]);

	const buildItems = (
		fields: readonly FormField[],
		scopeValues: Record<string, unknown>,
		nested = false,
	): Items => {
		// 复用表单运行时解算：条件显隐、规则赋值与计算值都要与填写页一致
		const states = resolveFieldStates(fields, schema.rules ?? [], {
			values: scopeValues,
			functions: DEFAULT_FUNCTION_REGISTRY,
		}).states;
		const items: Items = [];
		for (const field of fields) {
			if (hidden.has(field.key)) continue;
			const state = states[field.key];
			if (state && !state.visible) continue;
			const effectiveValue = state ? state.value : scopeValues[field.key];
			const fieldChanged = changed.has(field.key);
			const label = (
				<Space size={6} wrap>
					{field.label}
					{fieldChanged ? <Tag color="warning">已变更</Tag> : null}
				</Space>
			);
			const contentStyle = fieldChanged
				? { background: token.colorWarningBg }
				: undefined;

			if (field.type === "divider") {
				items.push({
					key: field.key,
					span: "filled",
					label: "",
					children: (
						<Typography.Text strong style={{ fontSize: 12 }}>
							{field.label}
						</Typography.Text>
					),
					contentStyle,
				});
				continue;
			}

			if (field.type === "group" || field.type === "subform") {
				const rows =
					field.type === "subform" && Array.isArray(effectiveValue)
						? (effectiveValue as Array<Record<string, unknown>>)
						: [];
				items.push({
					key: field.key,
					span: "filled",
					label,
					contentStyle,
					children:
						field.type === "subform" ? (
							rows.length === 0 ? (
								<Typography.Text type="secondary" style={{ fontSize: 12 }}>
									无明细
								</Typography.Text>
							) : (
								<div
									style={{ display: "flex", flexDirection: "column", gap: 8 }}
								>
									{rows.map((row, index) => {
										const rowStates = resolveFieldStates(
											field.children ?? [],
											[],
											{
												values: row,
												functions: DEFAULT_FUNCTION_REGISTRY,
											},
										).states;
										return (
											<Descriptions
												key={index}
												size="small"
												bordered
												column={Math.min(
													3,
													Math.max(1, field.children?.length ?? 1),
												)}
												styles={{
													label: {
														width: nested ? 110 : 130,
														fontSize: 12,
													},
												}}
												items={(field.children ?? [])
													.filter((child) => {
														if (hidden.has(child.key)) return false;
														const state = rowStates[child.key];
														return !state || state.visible;
													})
													.map((child) => ({
														key: child.key,
														label: (
															<Space size={4} wrap>
																{child.label}
																{changed.has(child.key) ? (
																	<Tag color="warning">已变更</Tag>
																) : null}
															</Space>
														),
														children: valueText(
															child,
															rowStates[child.key]?.value ?? row[child.key],
															refLabels,
														),
														contentStyle: changed.has(child.key)
															? { background: token.colorWarningBg }
															: undefined,
													}))}
											/>
										);
									})}
								</div>
							)
						) : (
							<Descriptions
								size="small"
								bordered
								column={2}
								styles={{ label: { width: 130, fontSize: 12 } }}
								items={buildItems(field.children ?? [], scopeValues, true)}
							/>
						),
				});
				continue;
			}

			items.push({
				key: field.key,
				label,
				span: (field.span ?? 24) > 12 ? "filled" : 1,
				contentStyle,
				children: (
					<span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
						{valueText(field, effectiveValue, refLabels)}
					</span>
				),
			});
		}
		return items;
	};

	if (schema.fields.length === 0) {
		return <Empty description="表单尚未配置字段" />;
	}

	return (
		<Descriptions
			bordered
			size="small"
			column={2}
			styles={{ label: { width: 160 } }}
			items={buildItems(schema.fields, values)}
		/>
	);
}
