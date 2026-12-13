/**
 * 表达式 printer：受控 AST → 规范文本
 *
 * 用途：编辑器回显、lint 错误定位、AI 输出规范化。
 * 与 parse.ts 构成双向：parse(print(ast)) 必须等于 ast（往返一致性由单测守门）。
 *
 * 括号策略：依靠 OPERATOR_PRECEDENCE 判断子节点是否需要补括号；
 * 同优先级的右操作数一律补括号，因为全部二元运算符都是左结合（a - (b - c) 不可省）。
 */

import {
	CONDITIONAL_PRECEDENCE,
	type ExprNode,
	OPERATOR_PRECEDENCE,
	UNARY_PRECEDENCE,
} from "./ast";

/** 运算符绑定优先级：数值越大结合越紧；字面量与函数调用视为初等项 */
function precedenceOf(node: ExprNode): number {
	switch (node.type) {
		case "literal":
		case "field":
		case "call":
			return UNARY_PRECEDENCE + 1;
		case "unary":
			return UNARY_PRECEDENCE;
		case "binary":
			return OPERATOR_PRECEDENCE[node.operator];
		case "conditional":
			return CONDITIONAL_PRECEDENCE;
	}
}

/** 字面量文本：字符串用双引号并转义，布尔用 Excel 大写形态 */
function printLiteral(node: Extract<ExprNode, { type: "literal" }>): string {
	const { value } = node;
	if (value === null) return "null";
	if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
	if (typeof value === "number") return String(value);
	return JSON.stringify(value);
}

/** 按优先级决定是否包裹括号 */
function printOperand(node: ExprNode, minPrecedence: number): string {
	const text = printNode(node);
	return precedenceOf(node) < minPrecedence ? `(${text})` : text;
}

function printNode(node: ExprNode): string {
	switch (node.type) {
		case "literal":
			return printLiteral(node);
		case "field":
			return node.key;
		case "unary": {
			// 嵌套一元运算补括号，避免 --x / !!x 的歧义
			const argument =
				node.argument.type === "unary"
					? `(${printNode(node.argument)})`
					: printOperand(node.argument, UNARY_PRECEDENCE);
			return `${node.operator}${argument}`;
		}
		case "binary": {
			const precedence = OPERATOR_PRECEDENCE[node.operator];
			const left = printOperand(node.left, precedence);
			// 左结合：右操作数同优先级时必须补括号
			const right = printOperand(node.right, precedence + 1);
			return `${left} ${node.operator} ${right}`;
		}
		case "call": {
			const args = node.args.map(printNode).join(", ");
			return `${node.name}(${args})`;
		}
		case "conditional": {
			const test = printOperand(node.test, CONDITIONAL_PRECEDENCE + 1);
			const consequent = printNode(node.consequent);
			const alternate = printNode(node.alternate);
			return `${test} ? ${consequent} : ${alternate}`;
		}
	}
}

/** 将受控 AST 输出为规范公式文本 */
export function printExpression(node: ExprNode): string {
	return printNode(node);
}
