/**
 * 联动规则面板：条件满足时改变目标字段的显隐/必填/只读/取值
 *
 * 每条规则一张可折叠卡片：头部给出序号、目标字段与动作摘要，操作（上下移 / 复制 / 删除）
 * 固定在右侧；指令层面的冲突（同字段多规则）由 lint 的 rule_conflict 就地提示。
 * 规则顺序有意义——赋值「后命中者覆盖先命中者」，因此提供上下移而不是拖拽。
 */
import {
	ArrowDownOutlined,
	ArrowUpOutlined,
	CopyOutlined,
	DeleteOutlined,
} from "@ant-design/icons";
import { Button, Select, Space, Tag, Typography, theme } from "antd";
import { useState } from "react";
import type { FieldEntry } from "../schema/field-tree";
import { isChoiceFieldType } from "../schema/form.constants";
import type { FormRule, FormRuleEffect } from "../schema/form.types";
import type { LintIssue } from "../schema/lint";
import { ExprField } from "./inspector/ExprField";
import {
	InspectorEmpty,
	SettingRow,
	SwitchRow,
} from "./inspector/InspectorLayout";
import { copyRuleId, nextRuleId, summarizeRuleEffect } from "./panel-model";

export interface RulesPanelProps {
	rules: FormRule[];
	/** 目标字段与表达式插入字段的可选项（含嵌套字段） */
	fieldOptions: readonly FieldEntry[];
	/** 表单 lint 结果：`rules[i].*` 的问题就地展示 */
	issues?: readonly LintIssue[];
	onChange: (rules: FormRule[]) => void;
}

/** 单条规则的编辑体：条件、目标、四项动作与两个表达式 */
function RuleEditor(props: {
	rule: FormRule;
	index: number;
	fieldOptions: readonly FieldEntry[];
	targetIsChoice: boolean;
	issues: readonly LintIssue[];
	onUpdate: (patch: Partial<FormRule>) => void;
	onPatchEffect: (patch: FormRuleEffect) => void;
}) {
	const { rule, index, onUpdate, onPatchEffect } = props;
	return (
		<div style={{ padding: "8px 10px 4px" }}>
			<ExprField
				label="条件"
				testId={`rule-when-${index}`}
				value={rule.when}
				placeholder='例如：类型 == "出差"'
				fieldOptions={props.fieldOptions}
				onChange={(value) => onUpdate({ when: value ?? "" })}
			/>
			<SettingRow label="目标字段" hint="条件命中时只作用于这一个字段">
				<Select
					data-testid={`rule-target-${index}`}
					style={{ width: "100%" }}
					placeholder="选择目标字段"
					value={rule.target || undefined}
					options={props.fieldOptions.map((entry) => ({
						value: entry.key,
						label: `${entry.label} · ${entry.key}`,
					}))}
					onChange={(value: string) => onUpdate({ target: value })}
				/>
			</SettingRow>
			<SwitchRow
				label="隐藏"
				checked={rule.effect.visible === false}
				onChange={(checked) =>
					onPatchEffect({ visible: checked ? false : undefined })
				}
			/>
			<SwitchRow
				label="必填"
				checked={rule.effect.required === true}
				onChange={(checked) =>
					onPatchEffect({ required: checked || undefined })
				}
			/>
			<SwitchRow
				label="只读"
				checked={rule.effect.disabled === true}
				onChange={(checked) =>
					onPatchEffect({ disabled: checked || undefined })
				}
			/>
			<SwitchRow
				label="条件不满足时清空"
				hint="与条件方向相反：条件转为不满足时把该字段置空"
				checked={rule.effect.clear === true}
				onChange={(checked) => onPatchEffect({ clear: checked || undefined })}
			/>
			<ExprField
				label="赋值公式"
				testId={`rule-value-${index}`}
				value={rule.effect.value}
				placeholder="条件满足时写入的值，例如：单价 * 数量"
				fieldOptions={props.fieldOptions}
				onChange={(value) => onPatchEffect({ value })}
			/>
			{props.targetIsChoice ? (
				<ExprField
					label="选项过滤"
					testId={`rule-options-from-${index}`}
					value={rule.effect.optionsFrom}
					placeholder="级联过滤表达式，例如：省市在选择项内"
					fieldOptions={props.fieldOptions}
					onChange={(value) => onPatchEffect({ optionsFrom: value })}
				/>
			) : null}
			{props.issues.map((issue) => (
				<Typography.Text
					key={`${issue.path}:${issue.code}`}
					type="danger"
					style={{ fontSize: 12, display: "block", marginTop: 4 }}
				>
					{issue.message}
				</Typography.Text>
			))}
		</div>
	);
}

export function RulesPanel(props: RulesPanelProps) {
	const { token } = theme.useToken();
	const { rules } = props;
	/** 记录被手动收起的规则；新规则与 AI 新增的规则默认展开 */
	const [collapsed, setCollapsed] = useState<string[]>([]);

	const update = (index: number, patch: Partial<FormRule>) => {
		const next = [...rules];
		next[index] = { ...next[index], ...patch };
		props.onChange(next);
	};

	const patchEffect = (index: number, patch: FormRuleEffect) =>
		update(index, { effect: { ...rules[index].effect, ...patch } });

	const move = (index: number, delta: number) => {
		const target = index + delta;
		if (target < 0 || target >= rules.length) return;
		const next = [...rules];
		const [moved] = next.splice(index, 1);
		next.splice(target, 0, moved);
		props.onChange(next);
	};

	const duplicate = (index: number) => {
		const copy: FormRule = {
			...rules[index],
			id: copyRuleId(rules[index], rules),
			effect: { ...rules[index].effect },
		};
		const next = [...rules];
		next.splice(index + 1, 0, copy);
		props.onChange(next);
	};

	const remove = (index: number) => {
		props.onChange(rules.filter((_rule, i) => i !== index));
	};

	const append = () => {
		props.onChange([
			...rules,
			{
				id: nextRuleId(rules),
				when: "",
				target: props.fieldOptions[0]?.key ?? "",
				effect: {},
			},
		]);
	};

	if (rules.length === 0) {
		return (
			<InspectorEmpty
				description="还没有联动规则"
				hint="规则在某个字段满足条件时改变其它字段的显隐、必填、只读或取值"
			>
				<Button type="dashed" block onClick={append}>
					添加规则
				</Button>
			</InspectorEmpty>
		);
	}

	return (
		<div>
			<Typography.Text type="secondary" style={{ fontSize: 12 }}>
				同字段多条规则同时命中时：隐藏 &gt; 只读 &gt; 必填 &gt;
				赋值（赋值以后命中者为准）。
			</Typography.Text>

			<div style={{ marginTop: 12 }}>
				{rules.map((rule, index) => {
					const targetEntry = props.fieldOptions.find(
						(entry) => entry.key === rule.target,
					);
					const targetLabel = targetEntry?.label ?? rule.target;
					const summaries = summarizeRuleEffect(rule.effect);
					const open = !collapsed.includes(rule.id);
					const ruleIssues = (props.issues ?? []).filter((issue) =>
						issue.path.startsWith(`rules[${index}]`),
					);

					return (
						<div
							key={rule.id}
							style={{
								border: `1px solid ${token.colorBorderSecondary}`,
								marginBottom: 8,
							}}
						>
							<div
								style={{
									display: "flex",
									alignItems: "center",
									gap: 8,
									padding: "4px 4px 4px 10px",
									background: token.colorFillQuaternary,
								}}
							>
								<button
									type="button"
									aria-expanded={open}
									aria-label={`规则 ${index + 1}`}
									onClick={() =>
										setCollapsed((previous) =>
											open
												? [...previous, rule.id]
												: previous.filter((id) => id !== rule.id),
										)
									}
									style={{
										flex: 1,
										minWidth: 0,
										display: "flex",
										alignItems: "center",
										gap: 8,
										padding: "4px 0",
										border: 0,
										background: "transparent",
										color: "inherit",
										cursor: "pointer",
										textAlign: "left",
									}}
								>
									<Typography.Text type="secondary" style={{ fontSize: 12 }}>
										#{index + 1}
									</Typography.Text>
									<Typography.Text
										style={{ fontSize: 12, maxWidth: 140 }}
										ellipsis
									>
										{targetLabel || "未选目标"}
									</Typography.Text>
									{summaries.length === 0 ? (
										<Typography.Text type="secondary" style={{ fontSize: 12 }}>
											未设置动作
										</Typography.Text>
									) : (
										summaries.map((label) => (
											<Tag key={label} style={{ marginInlineEnd: 0 }}>
												{label}
											</Tag>
										))
									)}
								</button>
								<Space size={0}>
									<Button
										type="text"
										size="small"
										icon={<ArrowUpOutlined />}
										aria-label="上移规则"
										disabled={index === 0}
										onClick={() => move(index, -1)}
									/>
									<Button
										type="text"
										size="small"
										icon={<ArrowDownOutlined />}
										aria-label="下移规则"
										disabled={index === rules.length - 1}
										onClick={() => move(index, 1)}
									/>
									<Button
										type="text"
										size="small"
										icon={<CopyOutlined />}
										aria-label="复制规则"
										onClick={() => duplicate(index)}
									/>
									<Button
										type="text"
										size="small"
										danger
										icon={<DeleteOutlined />}
										aria-label="删除规则"
										onClick={() => remove(index)}
									/>
								</Space>
							</div>
							{open ? (
								<RuleEditor
									rule={rule}
									index={index}
									fieldOptions={props.fieldOptions}
									targetIsChoice={Boolean(
										targetEntry && isChoiceFieldType(targetEntry.type),
									)}
									issues={ruleIssues}
									onUpdate={(patch) => update(index, patch)}
									onPatchEffect={(patch) => patchEffect(index, patch)}
								/>
							) : null}
						</div>
					);
				})}
			</div>

			<Button type="dashed" block onClick={append}>
				添加规则
			</Button>
		</div>
	);
}
