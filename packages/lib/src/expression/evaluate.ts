/**
 * 求值器：解释受控 AST，全程零 eval / 零 new Function
 *
 * 错误一律以结构化结果返回（code + message），不向上抛异常：
 * 联动规则与公式在渲染期高频执行，单点语法/数据错误不应打断整表渲染。
 */

import type { ExprNode } from "./ast";
import { parseExpression } from "./parse";
import { printExpression } from "./print";
import {
	callFunction,
	type FunctionContext,
	type FunctionRegistry,
	type PersonContext,
} from "./registry";
import {
	compareValues,
	ExpressionError,
	type ExprValue,
	requireNumber,
	toBoolean,
	toText,
} from "./value";

/** 求值选项 */
export interface EvaluateOptions {
	/** 字段值域：字段 key → 值。子表单内的公式由调用方传入行级作用域 */
	readonly values: Readonly<Record<string, unknown>>;
	/** 函数注册表 */
	readonly functions: FunctionRegistry;
	/** 人员上下文（人员类函数使用） */
	readonly person?: PersonContext;
}

export type EvaluateResult =
	| { readonly ok: true; readonly value: ExprValue }
	| { readonly ok: false; readonly code: string; readonly error: string };

/** 嵌套深度上限：防止畸形表达式把栈打爆 */
const MAX_DEPTH = 64;

function fail(code: string, error: string): EvaluateResult {
	return { ok: false, code, error };
}

function toResult(error: unknown): EvaluateResult {
	if (error instanceof ExpressionError) {
		return fail(error.code, error.message);
	}
	return fail(
		"eval_error",
		error instanceof Error ? error.message : "表达式求值失败",
	);
}

/** 二元运算：字符串拼接走 &，其余按 Excel 数值语义 */
function applyBinary(
	operator: Extract<ExprNode, { type: "binary" }>["operator"],
	left: ExprValue,
	right: ExprValue,
	label: string,
): ExprValue {
	switch (operator) {
		case "&":
			return toText(left) + toText(right);
		case "==":
			return compareValues(left, right) === 0;
		case "!=":
			return compareValues(left, right) !== 0;
		case "<":
			return compareValues(left, right) < 0;
		case "<=":
			return compareValues(left, right) <= 0;
		case ">":
			return compareValues(left, right) > 0;
		case ">=":
			return compareValues(left, right) >= 0;
		case "+":
			return requireNumber(left, label) + requireNumber(right, label);
		case "-":
			return requireNumber(left, label) - requireNumber(right, label);
		case "*":
			return requireNumber(left, label) * requireNumber(right, label);
		case "/": {
			const divisor = requireNumber(right, label);
			if (divisor === 0) {
				throw new ExpressionError("div_by_zero", "除数为 0");
			}
			return requireNumber(left, label) / divisor;
		}
		case "%": {
			const divisor = requireNumber(right, label);
			if (divisor === 0) {
				throw new ExpressionError("div_by_zero", "除数为 0");
			}
			return requireNumber(left, label) % divisor;
		}
		case "||":
			return toBoolean(left) || toBoolean(right);
		case "&&":
			return toBoolean(left) && toBoolean(right);
	}
}

function evaluateNode(
	node: ExprNode,
	options: EvaluateOptions,
	context: FunctionContext,
	depth: number,
): ExprValue {
	if (depth > MAX_DEPTH) {
		throw new ExpressionError("too_deep", "表达式嵌套过深");
	}

	switch (node.type) {
		case "literal":
			return node.value;
		case "field":
			// 未填写的字段视为空值而非错误——表单天然存在大量空字段
			return (options.values[node.key] as ExprValue | undefined) ?? null;
		case "unary": {
			const argument = evaluateNode(node.argument, options, context, depth + 1);
			if (node.operator === "!") return !toBoolean(argument);
			const num = requireNumber(argument, printExpression(node.argument));
			return node.operator === "-" ? -num : num;
		}
		case "binary": {
			// 逻辑运算短路，避免右侧的除零等错误被无谓触发
			if (node.operator === "&&") {
				const left = toBoolean(
					evaluateNode(node.left, options, context, depth + 1),
				);
				if (!left) return false;
				return toBoolean(evaluateNode(node.right, options, context, depth + 1));
			}
			if (node.operator === "||") {
				const left = toBoolean(
					evaluateNode(node.left, options, context, depth + 1),
				);
				if (left) return true;
				return toBoolean(evaluateNode(node.right, options, context, depth + 1));
			}
			const left = evaluateNode(node.left, options, context, depth + 1);
			const right = evaluateNode(node.right, options, context, depth + 1);
			return applyBinary(node.operator, left, right, printExpression(node));
		}
		case "conditional": {
			const test = toBoolean(
				evaluateNode(node.test, options, context, depth + 1),
			);
			return evaluateNode(
				test ? node.consequent : node.alternate,
				options,
				context,
				depth + 1,
			);
		}
		case "call": {
			const def = options.functions.get(node.name);
			if (!def) {
				throw new ExpressionError(
					"unknown_function",
					`未知函数「${node.name}」`,
				);
			}
			const args = node.args.map((arg) =>
				evaluateNode(arg, options, context, depth + 1),
			);
			return callFunction(def, args, context);
		}
	}
}

/** 求值受控 AST */
export function evaluateNodeSafe(
	node: ExprNode,
	options: EvaluateOptions,
): EvaluateResult {
	try {
		const context: FunctionContext = { person: options.person };
		return { ok: true, value: evaluateNode(node, options, context, 0) };
	} catch (error) {
		return toResult(error);
	}
}

/** 解析并求值公式文本 */
export function evaluateExpression(
	text: string,
	options: EvaluateOptions,
): EvaluateResult {
	const parsed = parseExpression(text);
	if (!parsed.ok) return fail("parse_error", parsed.error);
	return evaluateNodeSafe(parsed.node, options);
}

/**
 * 求布尔结果：供条件显隐与联动规则使用
 * 求值失败按 false 处理（规则不生效，字段保持基线状态），
 * 失败原因通过可选 onIssue 回调上报，避免静默吞错
 */
export function evaluateCondition(
	text: string,
	options: EvaluateOptions,
	onIssue?: (code: string, message: string) => void,
): boolean {
	const result = evaluateExpression(text, options);
	if (!result.ok) {
		onIssue?.(result.code, result.error);
		return false;
	}
	return toBoolean(result.value);
}
