/**
 * 属性面板：编辑选中字段的全部可配置项
 *
 * 所有输入都是受控的（value + onChange 直接产出 patch），不依赖 antd Form 的 name 注册——
 * 与渲染器同一取舍：单一数据源，避免「面板状态」与「schema」两份真值。
 *
 * 结构：常驻的基础属性 + 按字段类型门控的分节（校验 / 数据源 / 显隐计算 / 引用派生 / 统计 / 表单级标记）。
 * 门控表在 `panel-model.ts`，避免对分割线这类字段给出永远不生效的配置。
 */

import { Button, Space, Tag, Typography, theme } from "antd";
import type { FieldEntry } from "../schema/field-tree";
import {
	isAiFieldType,
	isDerivedFieldType,
	isReferenceFieldType,
} from "../schema/form.constants";
import type {
	FormField,
	FormFieldValidators,
	FormSchema,
} from "../schema/form.types";
import { fieldTypeLabel } from "./designer.utils";
import {
	compactSections,
	InspectorEmpty,
	type InspectorSectionItem,
	InspectorSections,
} from "./inspector/InspectorLayout";
import { AnalyticsSection } from "./inspector/properties/AnalyticsSection";
import { BasicSection } from "./inspector/properties/BasicSection";
import { BehaviorSection } from "./inspector/properties/BehaviorSection";
import { DataSourceSection } from "./inspector/properties/DataSourceSection";
import { MarkSection } from "./inspector/properties/MarkSection";
import { ReferenceSection } from "./inspector/properties/ReferenceSection";
import { ValidationSection } from "./inspector/properties/ValidationSection";
import {
	supportsAnalytics,
	supportsComputed,
	supportsDataSource,
	supportsValidators,
} from "./panel-model";

export interface PropertyPanelProps {
	field: FormField | null;
	/** 同作用域内可选的引用字段（lookup/rollup 的跳板）；仅在缺 fieldOptions 时使用 */
	referenceFieldKeys?: readonly string[];
	/** 全表单扁平字段（下拉展示 label · key、判断 key 重复） */
	fieldOptions?: readonly FieldEntry[];
	/** 表单级标记（标题字段 / 负责人字段）需要整份 schema */
	schema?: FormSchema;
	onPatch: (patch: Partial<FormField>) => void;
	onRemove: () => void;
	onSchemaChange?: (next: FormSchema) => void;
}

/** 引用 / 派生 / AI 分节的标题随时间类型变化 */
function referenceTitle(field: FormField): string {
	if (field.type === "ai") return "AI 生成";
	if (isReferenceFieldType(field.type)) return "引用配置";
	return "派生配置";
}

export function PropertyPanel(props: PropertyPanelProps) {
	const { token } = theme.useToken();
	const { field, onPatch } = props;
	if (!field) {
		return (
			<InspectorEmpty
				description="在画布中选择字段以编辑属性"
				hint="选中后可改名称、栅格宽度、校验与联动；批量调整请在 AI 对话中描述"
			/>
		);
	}

	const type = field.type;
	const validators = field.validators ?? {};
	const patchValidators = (patch: Partial<FormFieldValidators>) =>
		onPatch({ validators: { ...validators, ...patch } });
	const fieldOptions: readonly FieldEntry[] =
		props.fieldOptions ??
		(props.referenceFieldKeys ?? []).map((key) => ({
			key,
			label: key,
			type: "reference" as const,
			path: key,
			parentPath: "",
		}));

	const sections: InspectorSectionItem[] = compactSections([
		supportsValidators(type) && {
			key: "validators",
			title: "校验规则",
			summary: Object.values(validators).some(Boolean) ? "已配置" : undefined,
			children: (
				<ValidationSection field={field} onPatchValidators={patchValidators} />
			),
		},
		supportsDataSource(type) && {
			key: "data-source",
			title: "数据源",
			summary: field.options?.length ? `${field.options.length} 项` : undefined,
			children: <DataSourceSection field={field} onPatch={onPatch} />,
		},
		{
			key: "behavior",
			title: "显隐与计算",
			summary:
				field.visibleWhen || (supportsComputed(type) && field.computed)
					? "已配置"
					: undefined,
			children: (
				<BehaviorSection
					field={field}
					fieldOptions={fieldOptions}
					onPatch={onPatch}
				/>
			),
		},
		(isReferenceFieldType(type) ||
			isDerivedFieldType(type) ||
			isAiFieldType(type)) && {
			key: "reference",
			title: referenceTitle(field),
			children: (
				<ReferenceSection
					field={field}
					fieldOptions={fieldOptions}
					onPatch={onPatch}
				/>
			),
		},
		supportsAnalytics(type) && {
			key: "analytics",
			title: "统计声明",
			children: <AnalyticsSection field={field} onPatch={onPatch} />,
		},
		props.schema &&
			props.onSchemaChange && {
				key: "mark",
				title: "表单级标记",
				children: (
					<MarkSection
						schema={props.schema}
						fieldKey={field.key}
						fieldType={type}
						onSchemaChange={props.onSchemaChange}
					/>
				),
			},
	]);

	return (
		<div>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: 8,
					paddingBottom: 8,
					marginBottom: 12,
					borderBottom: `1px solid ${token.colorBorderSecondary}`,
				}}
			>
				<Space size={8}>
					<Tag style={{ marginInlineEnd: 0 }}>{fieldTypeLabel(type)}</Tag>
					{field.children?.length ? (
						<Typography.Text type="secondary" style={{ fontSize: 12 }}>
							{field.children.length} 个子字段
						</Typography.Text>
					) : null}
				</Space>
				<Button size="small" type="text" danger onClick={props.onRemove}>
					删除字段
				</Button>
			</div>

			<BasicSection
				field={field}
				fieldOptions={fieldOptions}
				onPatch={onPatch}
			/>

			{sections.length > 0 ? (
				<InspectorSections
					testId="designer-property-sections"
					items={sections}
				/>
			) : null}
		</div>
	);
}
