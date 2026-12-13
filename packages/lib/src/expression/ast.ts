/**
 * 表达式规范 AST：由 jsep 解析结果收敛而来的受控节点集
 *
 * 为什么要再收敛一层而不直接用 jsep 的节点：
 * 1. jsep 的 AST 近似 ESTree，包含 MemberExpression / SequenceExpression 等我们不接受的节点，
 *    在解析阶段就白名单过滤，能把「非法语法」提前到保存时暴露，而不是求值时才炸；
 * 2. 收敛后的节点集固定，求值器与 printer 只需处理 7 种节点，无分支遗漏风险；
 * 3. 节点形状精简，可安全序列化（虽当前存储用文本，但便于调试与错误定位）。
 *
 * 求值全程零 eval / 零 new Function：这里只做结构与语义解释。
 */

/** 二元运算符（含字符串拼接 &，遵循 Excel 语义） */
export const BINARY_OPERATORS = [
	"||",
	"&&",
	"==",
	"!=",
	"<",
	"<=",
	">",
	">=",
	"&",
	"+",
	"-",
	"*",
	"/",
	"%",
] as const;
export type BinaryOperator = (typeof BINARY_OPERATORS)[number];

/** 一元运算符 */
export const UNARY_OPERATORS = ["!", "-", "+"] as const;
export type UnaryOperator = (typeof UNARY_OPERATORS)[number];

/** 字面量取值：与 JSON 可表达的类型保持一致 */
export type ExprLiteral = string | number | boolean | null;

export type ExprNode =
	| { readonly type: "literal"; readonly value: ExprLiteral }
	| { readonly type: "field"; readonly key: string }
	| {
			readonly type: "unary";
			readonly operator: UnaryOperator;
			readonly argument: ExprNode;
	  }
	| {
			readonly type: "binary";
			readonly operator: BinaryOperator;
			readonly left: ExprNode;
			readonly right: ExprNode;
	  }
	| {
			readonly type: "call";
			readonly name: string;
			readonly args: readonly ExprNode[];
	  }
	| {
			readonly type: "conditional";
			readonly test: ExprNode;
			readonly consequent: ExprNode;
			readonly alternate: ExprNode;
	  };

/**
 * 运算符优先级：用于 printer 决定何时补括号
 * 数值越大结合越紧，与 Excel 习惯一致（& 紧于比较、松于加减）
 */
export const OPERATOR_PRECEDENCE: Record<BinaryOperator, number> = {
	"||": 1,
	"&&": 2,
	"==": 3,
	"!=": 3,
	"<": 3,
	"<=": 3,
	">": 3,
	">=": 3,
	"&": 4,
	"+": 5,
	"-": 5,
	"*": 6,
	"/": 6,
	"%": 6,
};

/** 一元运算符与函数调用的优先级（高于所有二元运算） */
export const UNARY_PRECEDENCE = 7;

/** 三元表达式与括号表达式的优先级（最低，等价于整条表达式） */
export const CONDITIONAL_PRECEDENCE = 0;

/** 遍历 AST 收集所有字段 key 引用（lint 与依赖分析共用） */
export function collectFieldRefs(
	node: ExprNode,
	into: Set<string> = new Set(),
): Set<string> {
	switch (node.type) {
		case "field":
			into.add(node.key);
			break;
		case "unary":
			collectFieldRefs(node.argument, into);
			break;
		case "binary":
			collectFieldRefs(node.left, into);
			collectFieldRefs(node.right, into);
			break;
		case "call":
			for (const arg of node.args) collectFieldRefs(arg, into);
			break;
		case "conditional":
			collectFieldRefs(node.test, into);
			collectFieldRefs(node.consequent, into);
			collectFieldRefs(node.alternate, into);
			break;
		case "literal":
			break;
	}
	return into;
}
