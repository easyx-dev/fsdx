/**
 * 字段控件分派：表单 DSL 的字段类型 → antd 控件
 *
 * 全部控件保持受控（value / onChange），可直接放进 antd `Form.Item`。
 * 日期一律在存储层用 ISO 字符串，控件内用 dayjs 转换——避免 Date 对象进入 jsonb。
 *
 * 只读（fieldAccess=read 或整体 disabled）时统一走 renderReadOnly：
 * 审批节点只读、详情预览与导出前预览都复用这条路径，保证显示口径一致。
 */

import { RichEditor } from "@fsdx/ui-spa/editor";
import { FileUpload, ImageUpload } from "@fsdx/ui-spa/upload";
import {
	Checkbox,
	DatePicker,
	Input,
	InputNumber,
	Radio,
	Select,
	Space,
	Switch,
	Tag,
	TimePicker,
	Typography,
} from "antd";
import dayjs from "dayjs";
import type { FormField, FormOption } from "../schema/form.types";
import { formatFieldDisplayValue } from "../schema/normalize";
import { useFormRendererContext } from "./context";
import { ReferenceSelect } from "./ReferenceSelect";

export interface FieldControlProps {
	field: FormField;
	value: unknown;
	onChange: (value: unknown) => void;
	/** 控件禁用（仍可提交既有值） */
	disabled?: boolean;
	/** 只读展示（不渲染输入控件） */
	readOnly?: boolean;
}

/** 取字段的可选项：静态 options 优先，其次字典 */
function optionsOf(
	field: FormField,
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>,
): FormOption[] {
	if (field.options?.length) return [...field.options];
	if (field.dictKey) return [...(dictOptions?.[field.dictKey] ?? [])];
	return [];
}

/** 只读展示：引用走标签、数组用顿号、布尔转是/否 */
function ReadOnlyValue(props: {
	field: FormField;
	value: unknown;
}): React.ReactElement {
	const context = useFormRendererContext();
	const { field, value } = props;
	const text = renderReadOnlyText(
		field,
		value,
		context.refLabels,
		context.dictOptions,
	);
	if (field.type === "reference" && Array.isArray(value) && value.length > 1) {
		return (
			<Space size={4} wrap>
				{value.map((item) => (
					<Tag key={String(item)}>
						{text.split("、").shift() ?? String(item)}
					</Tag>
				))}
			</Space>
		);
	}
	return <Typography.Text>{text}</Typography.Text>;
}

/** 只读文本化：委托纯逻辑层实现，保证详情 / 导出 / 打印口径一致 */
export function renderReadOnlyText(
	field: FormField,
	value: unknown,
	refLabels?: Readonly<Record<string, string>>,
	dictOptions?: Readonly<Record<string, readonly FormOption[]>>,
): string {
	return formatFieldDisplayValue(field, value, { refLabels, dictOptions });
}

/** 日期值 → dayjs（无效值返回 null） */
function toDayjs(value: unknown) {
	if (typeof value !== "string" || !value) return null;
	const parsed = dayjs(value);
	return parsed.isValid() ? parsed : null;
}

/** 主分派 */
export function FieldControl(props: FieldControlProps): React.ReactElement {
	const context = useFormRendererContext();
	const { field, value, onChange, disabled = false, readOnly = false } = props;
	const isDisabled = disabled || context.disabled === true;

	if (readOnly) return <ReadOnlyValue field={field} value={value} />;

	switch (field.type) {
		case "textarea":
			return (
				<Input.TextArea
					value={value as string | undefined}
					onChange={(event) => onChange(event.target.value)}
					placeholder={field.placeholder}
					disabled={isDisabled}
					autoSize={{ minRows: 3, maxRows: 8 }}
				/>
			);
		case "number":
			return (
				<InputNumber
					value={value as number | undefined}
					onChange={(next) => onChange(next ?? null)}
					placeholder={field.placeholder}
					disabled={isDisabled}
					style={{ width: "100%" }}
				/>
			);
		case "money":
			return (
				<InputNumber
					value={value as number | undefined}
					onChange={(next) => onChange(next ?? null)}
					placeholder={field.placeholder}
					disabled={isDisabled}
					precision={2}
					prefix="¥"
					style={{ width: "100%" }}
				/>
			);
		case "date":
			return (
				<DatePicker
					value={toDayjs(value)}
					onChange={(next) => onChange(next ? next.format("YYYY-MM-DD") : null)}
					disabled={isDisabled}
					style={{ width: "100%" }}
				/>
			);
		case "datetime":
			return (
				<DatePicker
					showTime
					value={toDayjs(value)}
					onChange={(next) =>
						onChange(next ? next.format("YYYY-MM-DD HH:mm:ss") : null)
					}
					disabled={isDisabled}
					style={{ width: "100%" }}
				/>
			);
		case "dateRange": {
			const range = Array.isArray(value) ? (value as string[]) : [];
			const start = toDayjs(range[0]);
			const end = toDayjs(range[1]);
			return (
				<DatePicker.RangePicker
					value={start && end ? [start, end] : null}
					onChange={(next) =>
						onChange(
							next?.[0] && next[1]
								? [next[0].format("YYYY-MM-DD"), next[1].format("YYYY-MM-DD")]
								: null,
						)
					}
					disabled={isDisabled}
					style={{ width: "100%" }}
				/>
			);
		}
		case "time":
			return (
				<TimePicker
					value={value ? dayjs(String(value), "HH:mm") : null}
					onChange={(next) => onChange(next ? next.format("HH:mm") : null)}
					disabled={isDisabled}
					format="HH:mm"
					style={{ width: "100%" }}
				/>
			);
		case "select":
		case "multiSelect": {
			const multiple = field.type === "multiSelect";
			return (
				<Select
					mode={multiple ? "multiple" : undefined}
					value={
						multiple
							? ((value as string[]) ?? [])
							: ((value as string) ?? undefined)
					}
					onChange={(next) =>
						onChange(multiple ? (next ?? []) : (next ?? null))
					}
					allowClear
					placeholder={field.placeholder}
					disabled={isDisabled}
					options={optionsOf(field, context.dictOptions)}
				/>
			);
		}
		case "radio":
			return (
				<Radio.Group
					value={value as string | undefined}
					onChange={(event) => onChange(event.target.value)}
					disabled={isDisabled}
					options={optionsOf(field, context.dictOptions)}
				/>
			);
		case "checkbox":
			return (
				<Checkbox.Group
					value={(value as string[]) ?? []}
					onChange={(next) => onChange(next)}
					disabled={isDisabled}
					options={optionsOf(field, context.dictOptions)}
				/>
			);
		case "switch":
			return (
				<Switch
					checked={value === true}
					onChange={(next) => onChange(next)}
					disabled={isDisabled}
				/>
			);
		case "richText":
			return (
				<RichEditor
					value={(value as string) ?? ""}
					onChange={(html) => onChange(html)}
					media={context.media}
				/>
			);
		case "upload":
			return context.fileAdapter ? (
				<FileUpload
					value={(value as string | string[]) ?? []}
					onChange={(next) => onChange(next)}
					maxCount={field.reference?.multiple === false ? 1 : 9}
					disabled={isDisabled}
					uploadFile={context.fileAdapter.uploadFile}
					fetchFiles={context.fileAdapter.fetchFiles}
					readUrl={context.fileAdapter.readUrl}
				/>
			) : (
				<Typography.Text type="secondary">未配置上传适配器</Typography.Text>
			);
		case "image":
			return context.fileAdapter ? (
				<ImageUpload
					value={(value as string | string[]) ?? []}
					onChange={(next) => onChange(next)}
					disabled={isDisabled}
					uploadFile={context.fileAdapter.uploadFile}
					fetchFiles={context.fileAdapter.fetchFiles}
					readUrl={context.fileAdapter.readUrl}
				/>
			) : (
				<Typography.Text type="secondary">未配置上传适配器</Typography.Text>
			);
		case "reference": {
			const source = field.reference
				? context.runtime?.references.get(field.reference.source)
				: undefined;
			return (
				<ReferenceSelect
					value={(value as string | string[]) ?? undefined}
					onChange={(next) => onChange(next)}
					source={source}
					multiple={field.reference?.multiple ?? source?.multiple ?? false}
					disabled={isDisabled}
					placeholder={field.placeholder}
					refLabels={context.refLabels}
					formCode={field.reference?.formCode}
				/>
			);
		}
		case "lookup":
		case "rollup":
		case "ai":
		case "subform":
		case "group":
		case "divider":
			// 派生字段由外部求值后以只读方式呈现；结构与子表单由渲染器负责布局
			return <ReadOnlyValue field={field} value={value} />;
		default:
			return (
				<Input
					value={value as string | undefined}
					onChange={(event) => onChange(event.target.value)}
					placeholder={field.placeholder}
					disabled={isDisabled}
				/>
			);
	}
}
