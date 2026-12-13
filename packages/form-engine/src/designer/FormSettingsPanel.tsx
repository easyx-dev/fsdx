/**
 * 表单设置面板：基本信息 / 关联字段 / 布局 / 单据编号
 *
 * 四节按改动频率排列：日常改标题与归属字段，编号规则只在建表时配一次。
 * 单据编号给出与实际取号同口径的示例，避免「格式写错直到提交后才发现」。
 */
import { Input, InputNumber, Select, Typography } from "antd";
import type { FieldEntry } from "../schema/field-tree";
import type { FormSchema } from "../schema/form.types";
import {
	InspectorSections,
	SettingRow,
	SwitchRow,
} from "./inspector/InspectorLayout";
import { serialPreview } from "./panel-model";

export interface FormSettingsPanelProps {
	schema: FormSchema;
	/** 全表单扁平字段：关联字段与编号字段的可选项 */
	fieldOptions: readonly FieldEntry[];
	onChange: (next: FormSchema) => void;
}

/** 可作为显示标签的字段（结构类字段没有值） */
const STRUCT_ONLY = new Set(["divider", "group", "subform"]);

export function FormSettingsPanel(props: FormSettingsPanelProps) {
	const { schema, onChange } = props;
	const valueOptions = props.fieldOptions
		.filter((entry) => !STRUCT_ONLY.has(entry.type))
		.map((entry) => ({
			value: entry.key,
			label: `${entry.label} · ${entry.key}`,
		}));
	const ownerOptions = props.fieldOptions
		.filter((entry) => entry.type === "reference")
		.map((entry) => ({
			value: entry.key,
			label: `${entry.label} · ${entry.key}`,
		}));
	const serial = schema.serial;
	const serialEnabled = Boolean(serial?.fieldKey);

	return (
		<InspectorSections
			testId="designer-form-settings"
			items={[
				{
					key: "basic",
					title: "基本信息",
					children: (
						<div>
							<SettingRow label="表单标题">
								<Input
									value={schema.title ?? ""}
									placeholder="填写页顶部展示的标题"
									onChange={(event) =>
										onChange({
											...schema,
											title: event.target.value || undefined,
										})
									}
								/>
							</SettingRow>
							<SettingRow label="说明">
								<Input.TextArea
									rows={2}
									value={schema.description ?? ""}
									placeholder="表单用途、填写须知"
									onChange={(event) =>
										onChange({
											...schema,
											description: event.target.value || undefined,
										})
									}
								/>
							</SettingRow>
						</div>
					),
				},
				{
					key: "relation",
					title: "关联字段",
					summary:
						schema.titleFieldKey || schema.ownerFieldKey ? "已配置" : undefined,
					children: (
						<div>
							<SettingRow
								label="标题字段"
								hint="其它表单引用本表单记录时，用它作为显示标签"
							>
								<Select
									allowClear
									style={{ width: "100%" }}
									placeholder="未设置"
									value={schema.titleFieldKey}
									options={valueOptions}
									onChange={(value?: string) =>
										onChange({ ...schema, titleFieldKey: value })
									}
								/>
							</SettingRow>
							<SettingRow
								label="负责人字段"
								hint="数据权限「本人」范围与待办归属的依据，须为引用字段"
							>
								<Select
									allowClear
									style={{ width: "100%" }}
									placeholder="未设置"
									value={schema.ownerFieldKey}
									options={ownerOptions}
									onChange={(value?: string) =>
										onChange({ ...schema, ownerFieldKey: value })
									}
								/>
							</SettingRow>
						</div>
					),
				},
				{
					key: "layout",
					title: "布局",
					children: (
						<SettingRow
							label="栅格基准列数"
							hint="字段未指定桌面宽度时按此分栏；引擎固定 24 栅格"
						>
							<InputNumber
								min={1}
								max={24}
								style={{ width: "100%" }}
								value={schema.layout?.columns ?? 24}
								onChange={(value) =>
									onChange({
										...schema,
										layout: { columns: value ?? 24 },
									})
								}
							/>
						</SettingRow>
					),
				},
				{
					key: "serial",
					title: "单据编号",
					summary: serialEnabled ? "已启用" : undefined,
					children: (
						<div>
							<SwitchRow
								label="启用自动编号"
								hint="提交时按「前缀 + 日期段 + 流水」生成，写入只读字段"
								checked={serialEnabled}
								onChange={(checked) =>
									onChange({
										...schema,
										serial: checked
											? {
													fieldKey:
														schema.serial?.fieldKey ||
														valueOptions[0]?.value ||
														"",
												}
											: undefined,
									})
								}
							/>
							{serialEnabled ? (
								<>
									<SettingRow label="编号字段">
										<Select
											style={{ width: "100%" }}
											placeholder="选择承载编号的字段"
											value={serial?.fieldKey || undefined}
											options={valueOptions}
											onChange={(value: string) =>
												onChange({
													...schema,
													serial: { ...schema.serial, fieldKey: value },
												})
											}
										/>
									</SettingRow>
									<SettingRow label="前缀">
										<Input
											value={serial?.prefix ?? ""}
											placeholder="例如 EXP-"
											onChange={(event) =>
												onChange({
													...schema,
													serial: {
														...schema.serial,
														prefix: event.target.value,
													},
												})
											}
										/>
									</SettingRow>
									<SettingRow
										label="日期段格式"
										hint="dayjs 记号，留空则编号不含日期"
									>
										<Input
											value={serial?.dateFormat ?? ""}
											placeholder="例如 YYYYMM"
											onChange={(event) =>
												onChange({
													...schema,
													serial: {
														...schema.serial,
														dateFormat: event.target.value,
													},
												})
											}
										/>
									</SettingRow>
									<SettingRow label="流水位数" hint="不足位数左补零">
										<InputNumber
											min={1}
											max={12}
											style={{ width: "100%" }}
											value={serial?.digits ?? 4}
											onChange={(value) =>
												onChange({
													...schema,
													serial: { ...schema.serial, digits: value ?? 4 },
												})
											}
										/>
									</SettingRow>
									<SettingRow label="重置周期">
										<Select
											style={{ width: "100%" }}
											value={serial?.reset ?? "none"}
											options={[
												{ value: "none", label: "不重置" },
												{ value: "year", label: "按年" },
												{ value: "month", label: "按月" },
												{ value: "day", label: "按日" },
											]}
											onChange={(value: "none" | "year" | "month" | "day") =>
												onChange({
													...schema,
													serial: { ...schema.serial, reset: value },
												})
											}
										/>
									</SettingRow>
									<SettingRow label="编号示例">
										<Typography.Text
											code
											style={{ fontSize: 12 }}
											data-testid="serial-preview"
										>
											{serialPreview(serial)}
										</Typography.Text>
									</SettingRow>
								</>
							) : null}
						</div>
					),
				},
			]}
		/>
	);
}
