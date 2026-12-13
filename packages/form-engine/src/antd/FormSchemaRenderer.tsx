/**
 * 表单渲染器：把 DSL 渲染为可填写的 antd 表单
 *
 * 状态单一来源：字段值由本组件自己的 values 状态持有，`Form.Item` **不接 name**。
 * 这是刻意的选择——若 Form.Item 接 name，antd 内部 store 会与组件状态形成两个权威数据源，
 * 提交与校验取值不一致（详见选型结论：这也是不引入 TanStack Form 的同一原因）。
 * 因此 Form 只承担布局与标签渲染，校验由与 schema 同源的 validateValues 完成。
 *
 * 联动、显隐、只读与计算值全部来自 resolveFieldStates（纯函数），
 * 因此「显示的值」与「提交的值」永远一致，只读详情页复用同一份解算结果。
 */

import {
	Button,
	Card,
	Col,
	type ColProps,
	Divider,
	Empty,
	Form,
	Row,
	Space,
	Typography,
} from "antd";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PersonContext } from "../schema/expression";
import { DEFAULT_FUNCTION_REGISTRY } from "../schema/expression";
import type { FormField, FormSchema } from "../schema/form.types";
import { type LayoutDevice, resolveSpan } from "../schema/layout";
import { collectDefaultValues } from "../schema/normalize";
import { type RuleIssue, resolveFieldStates } from "../schema/rules";
import type { FormRendererContextValue } from "./context";
import { FormRendererContext, resolveFieldAccess } from "./context";
import { FieldControl, renderReadOnlyText } from "./FieldControl";

export interface FormSchemaRendererProps {
	schema: FormSchema;
	/** 初始值：缺省用字段默认值 */
	initialValues?: Record<string, unknown>;
	/** 受控值；提供时组件不再自持状态 */
	values?: Record<string, unknown>;
	/** 值变化回调（受控与半受控都触发） */
	onChange?: (values: Record<string, unknown>) => void;
	/** 人员类函数的上下文 */
	person?: PersonContext;
	/** 整体禁用（可提交既有值） */
	disabled?: boolean;
	/** 只读展示模式（详情页/导出预览） */
	readOnly?: boolean;
	/** 字段错误文案（由 validateValues 结果转换而来） */
	errors?: Readonly<Record<string, string>>;
	/** 规则求值产生的问题上报 */
	onIssues?: (issues: RuleIssue[]) => void;
	/** 上下文注入（引用源运行时、字典、权限、上传等） */
	context?: Omit<FormRendererContextValue, "disabled">;
	/** 只渲染指定字段（如审批节点只显示部分字段） */
	visibleKeys?: readonly string[];
	/**
	 * 设计器强制设备：提供时忽略 antd 断点、直接按该设备解析 span
	 * （antd 响应式 props 监听视口，容器内预览不会触发，故需要显式覆盖）
	 */
	previewDevice?: LayoutDevice;
}

/** 字段列属性：运行时走 antd 断点（手机/平板/桌面），预览时按指定设备固定 */
function colPropsOf(
	field: FormField,
	columns: number,
	previewDevice?: LayoutDevice,
): ColProps {
	if (previewDevice)
		return { span: resolveSpan(field, columns, previewDevice) };
	return {
		xs: resolveSpan(field, columns, "mobile"),
		sm: resolveSpan(field, columns, "mobile"),
		md: resolveSpan(field, columns, "tablet"),
		lg: resolveSpan(field, columns, "desktop"),
		xl: resolveSpan(field, columns, "desktop"),
		xxl: resolveSpan(field, columns, "desktop"),
	};
}

export function FormSchemaRenderer(props: FormSchemaRendererProps) {
	const {
		schema,
		initialValues,
		values: controlledValues,
		onChange,
		person,
		disabled,
		readOnly,
		errors,
		onIssues,
		context,
		visibleKeys,
		previewDevice,
	} = props;

	const [innerValues, setInnerValues] = useState<Record<string, unknown>>(
		() => initialValues ?? collectDefaultValues(schema.fields),
	);
	const values = controlledValues ?? innerValues;
	const columns = schema.layout?.columns ?? 24;

	const functions = context?.runtime?.functions ?? DEFAULT_FUNCTION_REGISTRY;

	// 顶层解算：显隐/必填/只读/计算值
	const resolution = useMemo(
		() =>
			resolveFieldStates(schema.fields, schema.rules ?? [], {
				values,
				functions,
				person,
			}),
		[schema.fields, schema.rules, values, functions, person],
	);

	// 问题上报放在 effect 中：渲染期不应产生副作用
	const lastIssuesRef = useRef("");
	useEffect(() => {
		const signature = resolution.issues
			.map((issue) => `${issue.code}:${issue.message}`)
			.join("|");
		if (signature === lastIssuesRef.current) return;
		lastIssuesRef.current = signature;
		if (resolution.issues.length > 0) onIssues?.(resolution.issues);
	}, [resolution, onIssues]);

	const setValues = useCallback(
		(next: Record<string, unknown>) => {
			if (controlledValues === undefined) setInnerValues(next);
			onChange?.(next);
		},
		[controlledValues, onChange],
	);

	const updateField = useCallback(
		(fieldKey: string, fieldValue: unknown) => {
			setValues({ ...values, [fieldKey]: fieldValue });
		},
		[values, setValues],
	);

	const renderField = (
		field: FormField,
		value: unknown,
		onChangeField: (next: unknown) => void,
	) => {
		const state = resolution.states[field.key];
		const access = resolveFieldAccess(context ?? {}, field.key);
		const required = state?.required ?? false;
		const error = errors?.[field.key];
		return (
			<Form.Item
				key={field.key}
				label={field.label}
				required={required && !readOnly}
				help={error}
				validateStatus={error ? "error" : undefined}
				extra={field.description}
				style={{ marginBottom: 16 }}
			>
				<FieldControl
					field={field}
					value={value}
					onChange={onChangeField}
					disabled={disabled || (state?.disabled ?? false)}
					readOnly={readOnly || access === "read"}
				/>
			</Form.Item>
		);
	};

	/** 子表单：按行维护数组，行内字段以行作用域独立解算 */
	const renderSubform = (field: FormField) => {
		const rows = Array.isArray(values[field.key])
			? (values[field.key] as Array<Record<string, unknown>>)
			: [];
		const children = field.children ?? [];
		if (readOnly) {
			const visibleChildren = children.filter(
				(child) => resolveFieldAccess(context ?? {}, child.key) !== "hidden",
			);
			return (
				<div style={{ marginBottom: 16 }}>
					<Typography.Text strong>{field.label}</Typography.Text>
					{rows.length === 0 ? (
						<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="无明细" />
					) : (
						rows.map((row, index) => (
							<Card key={index} size="small" style={{ marginTop: 8 }}>
								{visibleChildren.map((child) => (
									<div key={child.key}>
										<Typography.Text type="secondary">
											{child.label}：
										</Typography.Text>
										{renderReadOnlyText(
											child,
											row[child.key],
											context?.refLabels,
											context?.dictOptions,
										)}
									</div>
								))}
							</Card>
						))
					)}
				</div>
			);
		}
		return (
			<Card
				size="small"
				title={field.label}
				style={{ marginBottom: 16 }}
				extra={
					<Button
						type="dashed"
						size="small"
						disabled={disabled}
						onClick={() => updateField(field.key, [...rows, {}])}
					>
						添加一行
					</Button>
				}
			>
				{rows.length === 0 && (
					<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无明细" />
				)}
				{rows.map((row, index) => {
					const rowStates = resolveFieldStates(children, [], {
						values: row,
						functions,
						person,
					}).states;
					return (
						<Row key={index} gutter={12} align="top">
							<Col flex="auto">
								<Row gutter={12}>
									{children.map((child) => {
										const childState = rowStates[child.key];
										if (childState && !childState.visible) return null;
										const access = resolveFieldAccess(context ?? {}, child.key);
										if (access === "hidden") return null;
										return (
											<Col
												{...colPropsOf(child, columns, previewDevice)}
												key={child.key}
											>
												<Form.Item
													label={child.label}
													required={childState?.required ?? false}
													style={{ marginBottom: 8 }}
												>
													<FieldControl
														field={child}
														value={row[child.key]}
														onChange={(next) => {
															const nextRows = rows.map((item, rowIndex) =>
																rowIndex === index
																	? { ...item, [child.key]: next }
																	: item,
															);
															updateField(field.key, nextRows);
														}}
														disabled={
															disabled || (childState?.disabled ?? false)
														}
														readOnly={access === "read"}
													/>
												</Form.Item>
											</Col>
										);
									})}
								</Row>
							</Col>
							<Col flex="none">
								<Button
									danger
									size="small"
									style={{ marginTop: 4 }}
									onClick={() =>
										updateField(
											field.key,
											rows.filter((_item, rowIndex) => rowIndex !== index),
										)
									}
								>
									删除
								</Button>
							</Col>
						</Row>
					);
				})}
			</Card>
		);
	};

	if (schema.fields.length === 0) {
		return <Empty description="表单尚未配置字段" />;
	}

	const allowedKeys = visibleKeys ? new Set(visibleKeys) : null;

	return (
		<FormRendererContext.Provider value={{ ...context, disabled }}>
			<Form layout="vertical" component="div">
				<Row gutter={[16, 12]}>
					{schema.fields.map((field) => {
						const state = resolution.states[field.key];
						const access = resolveFieldAccess(context ?? {}, field.key);
						// 权限隐藏优先于条件显隐：hidden 表示该用户完全不该看到
						if (access === "hidden") return null;
						if (!state?.visible && !readOnly) return null;
						if (state && !state.visible && readOnly) return null;
						if (allowedKeys && !allowedKeys.has(field.key)) return null;

						if (field.type === "divider") {
							return (
								<Col span={24} key={field.key}>
									<Divider
										titlePlacement="start"
										style={{ margin: "8px 0 16px" }}
									>
										{field.label}
									</Divider>
								</Col>
							);
						}

						if (field.type === "group") {
							return (
								<Col span={24} key={field.key}>
									<Card
										size="small"
										title={field.label}
										style={{ marginBottom: 16 }}
									>
										<Row gutter={[16, 12]}>
											{(field.children ?? []).map((child) => {
												const childState = resolution.states[child.key];
												if (childState && !childState.visible) return null;
												const childAccess = resolveFieldAccess(
													context ?? {},
													child.key,
												);
												if (childAccess === "hidden") return null;
												return (
													<Col
														{...colPropsOf(child, columns, previewDevice)}
														key={child.key}
													>
														{renderField(child, values[child.key], (next) =>
															updateField(child.key, next),
														)}
													</Col>
												);
											})}
										</Row>
									</Card>
								</Col>
							);
						}

						if (field.type === "subform") {
							return (
								<Col span={24} key={field.key}>
									{renderSubform(field)}
								</Col>
							);
						}

						// 计算与派生字段：值来自解算结果，控件恒为只读
						const isDerived =
							field.computed !== undefined ||
							field.type === "lookup" ||
							field.type === "rollup" ||
							field.type === "ai";
						return (
							<Col
								{...colPropsOf(field, columns, previewDevice)}
								key={field.key}
							>
								{renderField(
									field,
									isDerived ? state?.value : values[field.key],
									(next) => updateField(field.key, next),
								)}
							</Col>
						);
					})}
				</Row>
				{readOnly && (
					<Space style={{ marginTop: 8 }}>
						<Typography.Text type="secondary">
							只读模式：字段级权限与条件显隐已按当前用户解算
						</Typography.Text>
					</Space>
				)}
			</Form>
		</FormRendererContext.Provider>
	);
}
