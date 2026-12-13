/**
 * 审批操作条的可写字段编辑器：文本 / 数字 / 布尔三种最小控件
 *
 * 只覆盖审批人临时改字段的常见场景，复杂字段仍回原表单编辑。
 */

import type { FieldView } from "@fsdx/approval/antd";
import { Input, InputNumber, Select, Space, Typography } from "antd";

export interface WritableFieldsEditorProps {
	fields: readonly FieldView[];
	values: Record<string, unknown>;
	onChange: (patch: Record<string, unknown>) => void;
}

export function WritableFieldsEditor({
	fields,
	values,
	onChange,
}: WritableFieldsEditorProps) {
	return (
		<Space direction="vertical" size={8} className="w-full">
			{fields.map((field) => {
				const current = values[field.key];
				if (field.type === "number") {
					return (
						<div key={field.key}>
							<Typography.Text type="secondary" className="text-[12px]">
								{field.label}
							</Typography.Text>
							<InputNumber
								style={{ width: "100%" }}
								value={typeof current === "number" ? current : undefined}
								onChange={(value) => onChange({ [field.key]: value ?? null })}
							/>
						</div>
					);
				}
				if (field.type === "switch" || field.type === "boolean") {
					return (
						<div key={field.key} className="flex items-center justify-between">
							<Typography.Text type="secondary" className="text-[12px]">
								{field.label}
							</Typography.Text>
							<Select
								size="small"
								style={{ width: 100 }}
								value={current ? "true" : "false"}
								options={[
									{ value: "true", label: "是" },
									{ value: "false", label: "否" },
								]}
								onChange={(value) =>
									onChange({ [field.key]: value === "true" })
								}
							/>
						</div>
					);
				}
				return (
					<div key={field.key}>
						<Typography.Text type="secondary" className="text-[12px]">
							{field.label}
						</Typography.Text>
						<Input
							value={typeof current === "string" ? current : ""}
							onChange={(event) =>
								onChange({ [field.key]: event.target.value })
							}
						/>
					</div>
				);
			})}
		</Space>
	);
}
