/**
 * 表单级字段标记：把当前字段直接设为标题字段 / 负责人字段
 *
 * 这两项落在 schema 根上而不是字段上，所以走 onSchemaChange；
 * 负责人必须是引用字段（数据权限「本人」与待办按它找归属人）。
 */
import type { FormSchema } from "../../../schema/form.types";
import { SwitchRow } from "../InspectorLayout";

export interface MarkSectionProps {
	schema: FormSchema;
	fieldKey: string;
	fieldType: FormSchema["fields"][number]["type"];
	onSchemaChange: (next: FormSchema) => void;
}

export function MarkSection(props: MarkSectionProps) {
	const { schema, fieldKey } = props;
	const isReference = props.fieldType === "reference";

	return (
		<div>
			<SwitchRow
				label="作为标题字段"
				hint="其它表单引用本表单的记录时，用它作为显示标签"
				checked={schema.titleFieldKey === fieldKey}
				onChange={(checked) =>
					props.onSchemaChange({
						...schema,
						titleFieldKey: checked ? fieldKey : undefined,
					})
				}
			/>
			<SwitchRow
				label="作为负责人字段"
				hint={
					isReference
						? "决定待办归属与数据权限「本人」范围"
						: "必须是引用字段（用户 / 部门 / 组织）"
				}
				checked={schema.ownerFieldKey === fieldKey}
				disabled={!isReference}
				onChange={(checked) =>
					props.onSchemaChange({
						...schema,
						ownerFieldKey: checked ? fieldKey : undefined,
					})
				}
			/>
		</div>
	);
}
