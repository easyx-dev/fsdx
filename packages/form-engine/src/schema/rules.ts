/**
 * 联动规则求值：把字段基线属性 + 字段级条件 + 规则效果合成为最终字段状态
 *
 * 冲突消解采用业内口径（明道云「业务规则」）而非「数组顺序覆盖」——
 * 顺序覆盖在多条规则同时命中时行为不可预测，且调整规则顺序会改变业务语义。
 *
 * - 显隐：任一规则要求隐藏即隐藏（隐藏 > 显示）
 * - 可编辑：任一规则要求只读即只读（只读 > 可编辑）
 * - 必填：任一规则要求必填即必填（必填 > 可选）
 * - 只读字段不参与必填校验（否则用户永远无法提交）—— 只读 > 必填
 * - 赋值：后命中者覆盖先命中者（value 语义天然是「最后写入有效」）
 * - clear：该规则条件不满足时清空字段，属「条件不成立时的效果」，与 when 方向相反
 *
 * 全部为纯函数：同一 (schema, values) 必然得到同一状态，便于测试与预测。
 */

import type { FunctionRegistry, PersonContext } from "./expression";
import { evaluateExpression, toBoolean } from "./expression";
import type { FormField, FormRule, FormRuleEffect } from "./form.types";

/** 求值过程中的问题上报（不抛异常，避免单条规则拖垮整表渲染） */
export interface RuleIssue {
	code: string;
	message: string;
	/** 关联字段 key（能定位到时给出） */
	fieldKey?: string;
}

/** 单字段的最终状态 */
export interface FieldState {
	visible: boolean;
	required: boolean;
	disabled: boolean;
	/** 值是否由公式算出（渲染层据此标记为只读可计算字段） */
	computed: boolean;
	/** 生效值：计算值 > 规则赋值 > 原始输入 */
	value: unknown;
	/** 是否应被清空 */
	cleared: boolean;
}

/** 规则求值选项 */
export interface ResolveOptions {
	readonly values: Readonly<Record<string, unknown>>;
	readonly functions: FunctionRegistry;
	readonly person?: PersonContext;
}

/** 规则求值结果 */
export interface ResolveResult {
	states: Record<string, FieldState>;
	issues: RuleIssue[];
}

/** 单个目标字段的效果累加器：同一维度的「强势值」优先 */
interface EffectAccumulator {
	hidden?: boolean;
	shown?: boolean;
	readonlyFlag?: boolean;
	editableFlag?: boolean;
	requiredFlag?: boolean;
	optionalFlag?: boolean;
	assignedValue?: unknown;
	hasAssignedValue: boolean;
	cleared?: boolean;
}

function accumulator(): EffectAccumulator {
	return { hasAssignedValue: false };
}

/** 把一条效果并入累加器 */
function mergeEffect(acc: EffectAccumulator, effect: FormRuleEffect): void {
	if (effect.visible === false) acc.hidden = true;
	if (effect.visible === true) acc.shown = true;
	if (effect.disabled === true) acc.readonlyFlag = true;
	if (effect.disabled === false) acc.editableFlag = true;
	if (effect.required === true) acc.requiredFlag = true;
	if (effect.required === false) acc.optionalFlag = true;
}

/**
 * 解析单层字段的状态
 * 子表单的嵌套字段由渲染层按行调用本函数（行数据作为独立作用域），
 * 因此这里不做递归，避免在无行上下文时对子表单内部做出错误判断。
 */
export function resolveFieldStates(
	fields: readonly FormField[],
	rules: readonly FormRule[],
	options: ResolveOptions,
): ResolveResult {
	const issues: RuleIssue[] = [];
	const states: Record<string, FieldState> = {};

	/** 记录求值失败：条件失败按 false 处理，字段回到基线状态 */
	const reportFailure = (
		fieldKey: string | undefined,
		code: string,
		message: string,
	) => {
		issues.push({ code, message, fieldKey });
	};

	// 先建立基线状态与字段级条件显隐 / 计算值
	for (const field of fields) {
		let visible = true;
		const initialDisabled = field.disabled ?? false;
		const initialRequired = field.required ?? false;
		let value: unknown = options.values[field.key] ?? null;
		let computed = false;

		if (field.visibleWhen !== undefined) {
			const result = evaluateExpression(field.visibleWhen, options);
			if (result.ok) {
				visible = toBoolean(result.value);
			} else {
				reportFailure(field.key, result.code, result.error);
				// 条件无法求值时按「不隐藏」处理：隐藏字段会让用户无从填写
				visible = true;
			}
		}

		if (field.computed !== undefined) {
			const result = evaluateExpression(field.computed, options);
			if (result.ok) {
				value = result.value;
				computed = true;
			} else {
				reportFailure(field.key, result.code, result.error);
			}
		}

		// 计算字段不接受手工输入
		const disabled = initialDisabled || computed;
		states[field.key] = {
			visible,
			required: initialRequired,
			disabled,
			computed,
			value,
			cleared: false,
		};
	}

	// 再按目标字段累加规则效果
	const accumulators = new Map<string, EffectAccumulator>();
	for (const rule of rules) {
		if (!states[rule.target]) continue;

		const condition = evaluateExpression(rule.when, options);
		if (!condition.ok) {
			reportFailure(
				rule.target,
				condition.code,
				`规则「${rule.id}」：${condition.error}`,
			);
			// 条件失败时不施加 when 分支效果，但仍执行 clear（保守：不清空）
			continue;
		}

		const matched = toBoolean(condition.value);
		const acc = accumulators.get(rule.target) ?? accumulator();

		if (matched) {
			mergeEffect(acc, rule.effect);
			if (rule.effect.value !== undefined) {
				const assigned = evaluateExpression(rule.effect.value, options);
				if (assigned.ok) {
					acc.assignedValue = assigned.value;
					acc.hasAssignedValue = true;
				} else {
					reportFailure(
						rule.target,
						assigned.code,
						`规则「${rule.id}」赋值失败：${assigned.error}`,
					);
				}
			}
			if (rule.effect.optionsFrom !== undefined) {
				const filtered = evaluateExpression(rule.effect.optionsFrom, options);
				if (!filtered.ok) {
					reportFailure(
						rule.target,
						filtered.code,
						`规则「${rule.id}」选项过滤失败：${filtered.error}`,
					);
				}
			}
		} else if (rule.effect.clear) {
			// clear 是「条件不成立时的效果」
			acc.cleared = true;
		}

		accumulators.set(rule.target, acc);
	}

	// 最后合成：按固定优先级输出
	for (const [key, acc] of accumulators) {
		const state = states[key];
		if (!state) continue;

		if (acc.hidden) state.visible = false;
		else if (acc.shown) state.visible = true;

		if (acc.readonlyFlag) state.disabled = true;
		else if (acc.editableFlag) state.disabled = false;

		if (acc.requiredFlag) state.required = true;
		else if (acc.optionalFlag) state.required = false;

		if (acc.hasAssignedValue && !state.computed) {
			state.value = acc.assignedValue;
		}
		if (acc.cleared) {
			state.cleared = true;
			if (!state.computed) state.value = null;
		}

		// 只读优先于必填：无法编辑的字段不应阻塞提交
		if (state.disabled) state.required = false;
	}

	return { states, issues };
}

/** 派生可见字段 key 列表（渲染与导出共用同一口径） */
export function getVisibleFieldKeys(result: ResolveResult): string[] {
	return Object.entries(result.states)
		.filter(([, state]) => state.visible)
		.map(([key]) => key);
}

/** 派生当前必填且可见的字段 key 列表（提交前校验用） */
export function getRequiredFieldKeys(result: ResolveResult): string[] {
	return Object.entries(result.states)
		.filter(([, state]) => state.visible && state.required)
		.map(([key]) => key);
}
