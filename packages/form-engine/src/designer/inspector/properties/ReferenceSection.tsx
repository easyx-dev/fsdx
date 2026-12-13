/**
 * 引用 / 派生 / AI 字段的专属配置
 *
 * 三类的配置形态差异大，各自一个子组件；整节只在这三类字段上出现，
 * 不再对普通字段渲染一个空折叠块。
 */
import { Input, Select } from "antd";
import type { FieldEntry } from "../../../schema/field-tree";
import { AGGREGATIONS } from "../../../schema/form.constants";
import type { FormField } from "../../../schema/form.types";
import { ExprField } from "../ExprField";
import { SettingRow, SwitchRow } from "../InspectorLayout";

const REFERENCE_SOURCES = [
	{ value: "user", label: "用户" },
	{ value: "dept", label: "部门" },
	{ value: "org", label: "组织" },
	{ value: "form", label: "表单记录" },
];

export interface ReferenceSectionProps {
	field: FormField;
	/** 全表单扁平字段：跳板与 AI 输入字段从这里选 */
	fieldOptions: readonly FieldEntry[];
	onPatch: (patch: Partial<FormField>) => void;
}

/** 引用字段：引用源 + 多选 + 目标表单 + 过滤条件 */
function ReferenceFieldConfig(props: {
	field: FormField;
	fieldOptions: readonly FieldEntry[];
	onPatch: (patch: Partial<FormField>) => void;
}) {
	const { field, onPatch } = props;
	const reference = field.reference ?? { source: "user" };
	const patchReference = (patch: Partial<typeof reference>) =>
		onPatch({ reference: { ...reference, ...patch } });

	return (
		<div>
			<SettingRow
				label="引用源"
				hint="唯一性与可见性由宿主引用源负责（含软删与跨组织隔离）"
			>
				<Select
					data-testid="field-reference-source"
					style={{ width: "100%" }}
					value={reference.source}
					options={REFERENCE_SOURCES}
					onChange={(value: string) => patchReference({ source: value })}
				/>
			</SettingRow>
			<SwitchRow
				label="多选"
				checked={reference.multiple ?? false}
				onChange={(checked) => patchReference({ multiple: checked })}
			/>
			{reference.source === "form" ? (
				<SettingRow label="目标表单编码">
					<Input
						value={reference.formCode ?? ""}
						placeholder="例如 leave_request"
						onChange={(event) =>
							patchReference({ formCode: event.target.value || undefined })
						}
					/>
				</SettingRow>
			) : null}
			<ExprField
				label="过滤条件"
				testId="field-reference-filter"
				value={reference.filter}
				placeholder="例如：status == 'active'"
				fieldOptions={props.fieldOptions}
				onChange={(value) => patchReference({ filter: value })}
			/>
		</div>
	);
}

/** lookup / rollup：经本表单的引用字段跳板，取目标字段值或聚合 */
function DerivedFieldConfig(props: {
	field: FormField;
	fieldOptions: readonly FieldEntry[];
	onPatch: (patch: Partial<FormField>) => void;
}) {
	const { field, onPatch } = props;
	const references = props.fieldOptions.filter(
		(entry) => entry.type === "reference",
	);
	const config = field.rollup ?? field.lookup ?? { viaField: "", field: "" };

	if (field.type === "rollup") {
		const rollup = field.rollup ?? { viaField: "", field: "", agg: "sum" };
		return (
			<div>
				<SettingRow label="关联跳板" hint="必须是本表单中的引用字段">
					<Select
						style={{ width: "100%" }}
						placeholder="选择引用字段"
						value={rollup.viaField || undefined}
						options={references.map((entry) => ({
							value: entry.key,
							label: `${entry.label} · ${entry.key}`,
						}))}
						onChange={(value: string) =>
							onPatch({ rollup: { ...rollup, viaField: value } })
						}
					/>
				</SettingRow>
				<SettingRow label="目标字段" hint="由引用源的字段清单声明">
					<Input
						value={rollup.field}
						placeholder="例如 amount"
						onChange={(event) =>
							onPatch({ rollup: { ...rollup, field: event.target.value } })
						}
					/>
				</SettingRow>
				<SettingRow label="聚合方式">
					<Select
						style={{ width: "100%" }}
						value={rollup.agg}
						options={AGGREGATIONS.map((agg) => ({ value: agg, label: agg }))}
						onChange={(value: (typeof AGGREGATIONS)[number]) =>
							onPatch({ rollup: { ...rollup, agg: value } })
						}
					/>
				</SettingRow>
			</div>
		);
	}

	return (
		<div>
			<SettingRow label="关联跳板" hint="必须是本表单中的引用字段">
				<Select
					style={{ width: "100%" }}
					placeholder="选择引用字段"
					value={config.viaField || undefined}
					options={references.map((entry) => ({
						value: entry.key,
						label: `${entry.label} · ${entry.key}`,
					}))}
					onChange={(value: string) =>
						onPatch({ lookup: { ...config, viaField: value } })
					}
				/>
			</SettingRow>
			<SettingRow label="目标字段" hint="实时派生不落库，仅用于展示与导出">
				<Input
					value={config.field}
					placeholder="例如 name"
					onChange={(event) =>
						onPatch({ lookup: { ...config, field: event.target.value } })
					}
				/>
			</SettingRow>
		</div>
	);
}

/** AI 字段：生成指令 + 参与生成的输入字段 + 产出形态 */
function AiFieldConfig(props: {
	field: FormField;
	fieldOptions: readonly FieldEntry[];
	onPatch: (patch: Partial<FormField>) => void;
}) {
	const { field, onPatch } = props;
	const ai = field.ai ?? { prompt: "" };
	const patchAi = (patch: Partial<typeof ai>) =>
		onPatch({ ai: { ...ai, ...patch } });

	return (
		<div>
			<SettingRow label="生成指令">
				<Input.TextArea
					rows={3}
					value={ai.prompt}
					placeholder="例如：根据申请事由生成一句摘要"
					onChange={(event) => patchAi({ prompt: event.target.value })}
				/>
			</SettingRow>
			<SettingRow label="输入字段" hint="提交后由 AI 读取这些字段的值">
				<Select
					mode="multiple"
					style={{ width: "100%" }}
					placeholder="留空表示使用整张表单"
					value={ai.inputFields ?? []}
					options={props.fieldOptions
						.filter((entry) => entry.key !== field.key)
						.map((entry) => ({
							value: entry.key,
							label: `${entry.label} · ${entry.key}`,
						}))}
					onChange={(value: string[]) =>
						patchAi({ inputFields: value.length ? value : undefined })
					}
				/>
			</SettingRow>
			<SettingRow label="产出形态">
				<Select
					style={{ width: "100%" }}
					value={ai.outputType ?? "text"}
					options={[
						{ value: "text", label: "文本" },
						{ value: "select", label: "选项（取值需在选项范围内）" },
					]}
					onChange={(value: "text" | "select") =>
						patchAi({ outputType: value })
					}
				/>
			</SettingRow>
		</div>
	);
}

export function ReferenceSection(props: ReferenceSectionProps) {
	if (props.field.type === "reference") {
		return (
			<ReferenceFieldConfig
				field={props.field}
				fieldOptions={props.fieldOptions}
				onPatch={props.onPatch}
			/>
		);
	}
	if (props.field.type === "ai") {
		return (
			<AiFieldConfig
				field={props.field}
				fieldOptions={props.fieldOptions}
				onPatch={props.onPatch}
			/>
		);
	}
	return (
		<DerivedFieldConfig
			field={props.field}
			fieldOptions={props.fieldOptions}
			onPatch={props.onPatch}
		/>
	);
}
