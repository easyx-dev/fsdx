/**
 * 字段基础属性：名称 / key / 说明 / 占位 / 三端栅格宽度 / 必填只读 / 默认值
 *
 * 这部分常驻显示（不折叠）——它是选中字段后最高频的改动项。
 */
import {
	DatePicker,
	Input,
	InputNumber,
	Select,
	TimePicker,
	Typography,
} from "antd";
import dayjs from "dayjs";
import type { FieldEntry } from "../../../schema/field-tree";
import type {
	FormField,
	FormOption,
	JsonValue,
} from "../../../schema/form.types";
import { isFullWidthType, resolveSpan } from "../../../schema/layout";
import { supportsDefaultValue, supportsInputState } from "../../panel-model";
import { SettingRow, SwitchRow } from "../InspectorLayout";

export interface BasicSectionProps {
	field: FormField;
	/** 全表单扁平字段：用于判断 key 是否重复 */
	fieldOptions: readonly FieldEntry[];
	onPatch: (patch: Partial<FormField>) => void;
}

/** 三端宽度：一行三列，缺省值写在 placeholder 里（平板/手机由 resolveSpan 推导） */
function GridWidthEditor(props: {
	field: FormField;
	onPatch: (patch: Partial<FormField>) => void;
}) {
	const { field, onPatch } = props;
	const tabletDefault = resolveSpan(field, 24, "tablet");
	const items: Array<{
		label: string;
		value: number | undefined;
		placeholder: string;
		patch: (value: number | undefined) => Partial<FormField>;
	}> = [
		{
			label: "桌面",
			value: field.span,
			placeholder: "24",
			patch: (value) => ({ span: value }),
		},
		{
			label: "平板",
			value: field.spanTablet,
			placeholder: String(tabletDefault),
			patch: (value) => ({ spanTablet: value }),
		},
		{
			label: "手机",
			value: field.spanMobile,
			placeholder: "24",
			patch: (value) => ({ spanMobile: value }),
		},
	];

	return (
		<SettingRow
			label="栅格宽度"
			hint="留空即按规则推导：平板 span ≤ 12 取 12、否则整行 24；手机整行 24"
		>
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(3, 1fr)",
					gap: 8,
				}}
			>
				{items.map((item) => (
					<div key={item.label}>
						<Typography.Text type="secondary" style={{ fontSize: 11 }}>
							{item.label}
						</Typography.Text>
						<InputNumber
							min={1}
							max={24}
							style={{ width: "100%" }}
							value={item.value}
							placeholder={item.placeholder}
							onChange={(value) =>
								onPatch(item.patch(value === null ? undefined : value))
							}
						/>
					</div>
				))}
			</div>
		</SettingRow>
	);
}

/** 默认值：按字段类型给最合适的控件，日期类仍以 ISO 字符串落库 */
function DefaultValueEditor(props: {
	field: FormField;
	onPatch: (patch: Partial<FormField>) => void;
}) {
	const { field, onPatch } = props;
	const value = field.defaultValue;
	const options: FormOption[] = field.options ?? [];
	const patchValue = (next: JsonValue | undefined) =>
		onPatch({ defaultValue: next });

	switch (field.type) {
		case "number":
		case "money":
			return (
				<SettingRow label="默认值">
					<InputNumber
						style={{ width: "100%" }}
						value={typeof value === "number" ? value : undefined}
						onChange={(next) => patchValue(next ?? undefined)}
					/>
				</SettingRow>
			);
		case "switch":
			return (
				<SettingRow label="默认值">
					<Select
						allowClear
						style={{ width: "100%" }}
						placeholder="未设置"
						value={typeof value === "boolean" ? String(value) : undefined}
						options={[
							{ value: "true", label: "开" },
							{ value: "false", label: "关" },
						]}
						onChange={(next?: string) =>
							patchValue(next === undefined ? undefined : next === "true")
						}
					/>
				</SettingRow>
			);
		case "date":
		case "datetime":
			return (
				<SettingRow label="默认值">
					<DatePicker
						style={{ width: "100%" }}
						showTime={field.type === "datetime"}
						value={value ? dayjs(String(value)) : null}
						onChange={(next) =>
							patchValue(
								next
									? next.format(
											field.type === "datetime"
												? "YYYY-MM-DD HH:mm:ss"
												: "YYYY-MM-DD",
										)
									: undefined,
							)
						}
					/>
				</SettingRow>
			);
		case "time":
			return (
				<SettingRow label="默认值">
					<TimePicker
						style={{ width: "100%" }}
						value={value ? dayjs(String(value), "HH:mm") : null}
						onChange={(next) =>
							patchValue(next ? next.format("HH:mm") : undefined)
						}
					/>
				</SettingRow>
			);
		case "select":
		case "radio":
			return (
				<SettingRow label="默认值">
					<Select
						allowClear
						style={{ width: "100%" }}
						placeholder="未设置"
						value={typeof value === "string" ? value : undefined}
						options={options.map((option) => ({
							value: option.value,
							label: option.label,
						}))}
						onChange={(next?: string) => patchValue(next)}
					/>
				</SettingRow>
			);
		case "multiSelect":
		case "checkbox":
			return (
				<SettingRow label="默认值">
					<Select
						mode="multiple"
						allowClear
						style={{ width: "100%" }}
						placeholder="未设置"
						value={Array.isArray(value) ? value.map(String) : undefined}
						options={options.map((option) => ({
							value: option.value,
							label: option.label,
						}))}
						onChange={(next: string[]) =>
							patchValue(next.length ? next : undefined)
						}
					/>
				</SettingRow>
			);
		default:
			return (
				<SettingRow label="默认值">
					<Input
						value={typeof value === "string" ? value : ""}
						placeholder="留空表示不预填"
						onChange={(event) => patchValue(event.target.value || undefined)}
					/>
				</SettingRow>
			);
	}
}

export function BasicSection(props: BasicSectionProps) {
	const { field, onPatch } = props;
	const duplicateKey =
		props.fieldOptions.filter((entry) => entry.key === field.key).length > 1;
	const keyInvalid = !field.key.trim();
	const fullWidth = isFullWidthType(field.type);

	return (
		<div>
			<SettingRow label="字段名称">
				<Input
					value={field.label}
					onChange={(event) => onPatch({ label: event.target.value })}
				/>
			</SettingRow>

			<SettingRow
				label="字段 key"
				hint="公式、数据与统计以 key 为准；改动会让既有公式与历史数据失联"
			>
				<Input
					data-testid="field-key"
					value={field.key}
					status={keyInvalid || duplicateKey ? "warning" : undefined}
					onChange={(event) => onPatch({ key: event.target.value })}
				/>
				{keyInvalid ? (
					<Typography.Text type="danger" style={{ fontSize: 12 }}>
						key 不能为空
					</Typography.Text>
				) : duplicateKey ? (
					<Typography.Text type="danger" style={{ fontSize: 12 }}>
						与其它字段重名，公式引用会产生歧义
					</Typography.Text>
				) : null}
			</SettingRow>

			<SettingRow label="说明">
				<Input
					value={field.description ?? ""}
					placeholder="显示在字段标签下方的辅助说明"
					onChange={(event) =>
						onPatch({ description: event.target.value || undefined })
					}
				/>
			</SettingRow>

			{supportsInputState(field.type) ? (
				<SettingRow label="占位提示">
					<Input
						value={field.placeholder ?? ""}
						placeholder="输入框内的灰字提示"
						onChange={(event) =>
							onPatch({ placeholder: event.target.value || undefined })
						}
					/>
				</SettingRow>
			) : null}

			{fullWidth ? (
				<SettingRow label="栅格宽度" hint="分组 / 子表单 / 分割线始终占满整行">
					<Typography.Text type="secondary" style={{ fontSize: 12 }}>
						整行（24 栅格）
					</Typography.Text>
				</SettingRow>
			) : (
				<GridWidthEditor field={field} onPatch={onPatch} />
			)}

			{supportsInputState(field.type) ? (
				<>
					<SwitchRow
						label="必填"
						checked={field.required ?? false}
						onChange={(checked) => onPatch({ required: checked })}
					/>
					<SwitchRow
						label="只读"
						hint={
							field.computed
								? "已配置计算值，提交时该字段不会按输入取值"
								: undefined
						}
						checked={field.disabled ?? false}
						onChange={(checked) => onPatch({ disabled: checked })}
					/>
				</>
			) : null}

			{supportsDefaultValue(field.type) ? (
				<DefaultValueEditor field={field} onPatch={onPatch} />
			) : null}
		</div>
	);
}
