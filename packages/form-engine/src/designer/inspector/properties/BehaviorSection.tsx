/**
 * 显隐与计算：visibleWhen 与 computed 两个表达式入口
 *
 * computed 一经配置会同时把字段置为只读——值由公式算出，再让用户手改没有意义。
 */
import type { FieldEntry } from "../../../schema/field-tree";
import type { FormField } from "../../../schema/form.types";
import { supportsComputed } from "../../panel-model";
import { ExprField } from "../ExprField";

export interface BehaviorSectionProps {
	field: FormField;
	fieldOptions: readonly FieldEntry[];
	onPatch: (patch: Partial<FormField>) => void;
}

export function BehaviorSection(props: BehaviorSectionProps) {
	const { field, onPatch } = props;
	return (
		<div>
			<ExprField
				label="条件显隐"
				testId="field-visible-when"
				value={field.visibleWhen}
				placeholder='例如：类型 == "出差"'
				fieldOptions={props.fieldOptions}
				onChange={(value) => onPatch({ visibleWhen: value })}
			/>
			{supportsComputed(field.type) ? (
				<ExprField
					label="计算值"
					testId="field-computed"
					value={field.computed}
					placeholder="例如：单价 * 数量"
					fieldOptions={props.fieldOptions}
					onChange={(value) =>
						onPatch({
							computed: value,
							disabled: Boolean(value) || field.disabled,
						})
					}
				/>
			) : null}
		</div>
	);
}
