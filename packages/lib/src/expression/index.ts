/**
 * 表达式层门面：解析 / 打印 / 求值 / 函数库
 *
 * 全部为纯逻辑，不依赖 React、antd 与环境变量，服务端与客户端共用同一套语义。
 */

export {
	BINARY_OPERATORS,
	type BinaryOperator,
	CONDITIONAL_PRECEDENCE,
	collectFieldRefs,
	type ExprLiteral,
	type ExprNode,
	OPERATOR_PRECEDENCE,
	UNARY_OPERATORS,
	UNARY_PRECEDENCE,
	type UnaryOperator,
} from "./ast";
export {
	type EvaluateOptions,
	type EvaluateResult,
	evaluateCondition,
	evaluateExpression,
	evaluateNodeSafe,
} from "./evaluate";
export {
	createFormFunctionRegistry,
	DEFAULT_FUNCTION_REGISTRY,
	describeFunctionSignatures,
	describeFunctionsByCategory,
	type FunctionSignature,
} from "./functions";
export {
	type ExpressionParseResult,
	isParseableExpression,
	parseExpression,
} from "./parse";
export { printExpression } from "./print";
export {
	callFunction,
	createFunctionRegistry,
	FUNCTION_CATEGORIES,
	type FunctionCategory,
	type FunctionContext,
	type FunctionDef,
	type FunctionRegistry,
	type PersonContext,
} from "./registry";
export {
	compareValues,
	ExpressionError,
	type ExprValue,
	fromDayjs,
	isBlank,
	requireNumber,
	toBoolean,
	toDayjs,
	toNumber,
	toText,
} from "./value";
