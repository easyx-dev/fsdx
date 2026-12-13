/**
 * 数据源：静态选项或字典编码（选择类字段专属）
 *
 * 运行时字典优先于静态选项，两者并存时以字典为准，故在字典行给出提示。
 */
import { Input } from "antd";
import type { FormField, FormOption } from "../../../schema/form.types";
import { SettingRow } from "../InspectorLayout";
import { OptionsEditor } from "../OptionsEditor";

export interface DataSourceSectionProps {
	field: FormField;
	onPatch: (patch: Partial<FormField>) => void;
}

export function DataSourceSection(props: DataSourceSectionProps) {
	const { field, onPatch } = props;
	return (
		<div>
			<SettingRow label="静态选项">
				<OptionsEditor
					options={field.options ?? []}
					onChange={(options: FormOption[]) => onPatch({ options })}
				/>
			</SettingRow>
			<SettingRow
				label="字典编码"
				hint="填了字典编码时以字典项为准，静态选项不再生效"
			>
				<Input
					value={field.dictKey ?? ""}
					placeholder="例如 leave_type"
					onChange={(event) =>
						onPatch({ dictKey: event.target.value || undefined })
					}
				/>
			</SettingRow>
		</div>
	);
}
