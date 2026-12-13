/**
 * 表达式输入：字段条件/计算值与规则条件/赋值共用
 *
 * 解析在输入时即时进行，错误就地提示（不必等到保存）；「插入字段」把字段 key
 * 追加到表达式末尾，避免手敲 ASCII key 出错——表达式里的字段引用只认 key。
 */
import { Input, Select, Typography } from "antd";
import type { ReactNode } from "react";
import { parseExpression } from "../../schema/expression";
import type { FieldEntry } from "../../schema/field-tree";
import { SettingRow } from "./InspectorLayout";

export interface ExprFieldProps {
	label: ReactNode;
	value?: string;
	placeholder?: string;
	/** 可插入的字段；不传则不提供插入入口 */
	fieldOptions?: readonly FieldEntry[];
	/** 控件定位（e2e 与排查用） */
	testId?: string;
	onChange: (value: string | undefined) => void;
}

export function ExprField(props: ExprFieldProps) {
	const text = props.value?.trim() ? props.value : undefined;
	const parsed = text ? parseExpression(text) : null;
	const error = parsed && !parsed.ok ? parsed.error : undefined;

	return (
		<SettingRow
			label={props.label}
			extra={
				props.fieldOptions?.length ? (
					<Select
						size="small"
						placeholder="插入字段"
						value={undefined}
						style={{ width: 108 }}
						options={props.fieldOptions.map((entry) => ({
							value: entry.key,
							label: `${entry.label} · ${entry.key}`,
						}))}
						onChange={(key: string) => {
							const next = `${props.value ?? ""}${props.value?.trim() ? " " : ""}${key} `;
							props.onChange(next);
						}}
					/>
				) : null
			}
		>
			<Input
				data-testid={props.testId}
				value={props.value ?? ""}
				placeholder={props.placeholder}
				status={error ? "error" : undefined}
				onChange={(event) => props.onChange(event.target.value || undefined)}
			/>
			{error ? (
				<Typography.Text type="danger" style={{ fontSize: 12 }}>
					{error}
				</Typography.Text>
			) : null}
		</SettingRow>
	);
}
