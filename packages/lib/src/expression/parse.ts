/**
 * 表达式解析：jsep 只承担词法/语法，产出的 ESTree 风格节点在此收敛为受控 AST
 *
 * 与 Excel 语义对齐的修正：
 * - jsep 默认把 & 排在比较运算之下（更松），Excel 是 & 紧于比较，故重设为 8
 * - 额外接受 Excel 习惯的 =（等号）与 <>（不等号），统一归一为 == / !=
 * - 拒绝位运算、幂运算、?? 等本引擎不支持的运算符，报错时点名具体运算符
 *
 * 安全边界：MemberExpression / ArrayExpression / ThisExpression / SequenceExpression 等
 * 一律在此拒绝，绝不进入求值器（防止通过原型链取到任意属性）
 */

import jsep from "jsep";
import {
	BINARY_OPERATORS,
	type BinaryOperator,
	type ExprNode,
	UNARY_OPERATORS,
	type UnaryOperator,
} from "./ast";

/** jsep 的节点形状（仅声明用到的字段，避免依赖其 export= 类型细节） */
interface JsepNode {
	type: string;
	operator?: string;
	name?: string;
	value?: unknown;
	argument?: JsepNode;
	left?: JsepNode;
	right?: JsepNode;
	test?: JsepNode;
	consequent?: JsepNode;
	alternate?: JsepNode;
	callee?: JsepNode;
	arguments?: JsepNode[];
}

interface JsepApi {
	(expression: string): JsepNode;
	addBinaryOp(op: string, precedence: number, rightToLeft?: boolean): void;
	addLiteral(name: string, value: unknown): void;
}

// jsep 内置 &（优先级 5）与比较运算，需按 Excel 语义重排；
// = 与 <> 为额外注册，两者都比 == / != 长，jsep 取最长匹配故不冲突；
// TRUE / FALSE 需显式注册为字面量——jsep 默认只认小写 true/false，
// 而 Excel 用户习惯写大写，否则会被当成字段名并触发「悬空引用」
const jsepParser = jsep as unknown as JsepApi;
jsepParser.addBinaryOp("&", 8);
jsepParser.addBinaryOp("=", 6);
jsepParser.addBinaryOp("<>", 6);
jsepParser.addLiteral("TRUE", true);
jsepParser.addLiteral("FALSE", false);

/** 解析阶段可接受的运算符别名 → 规范运算符 */
const OPERATOR_ALIASES: Record<string, BinaryOperator> = {
	"=": "==",
	"<>": "!=",
};

/**
 * jsep 按 JS 规则反转义字符串：`"\d"` 会丢掉反斜杠变成 `d`，正则模式因此失效。
 * Excel 用户与 AI 都习惯直接写单反斜杠，故解析前把「未知转义」补成 `\\`，
 * 已知转义（\\ \" \n \t \u 等）原样保留交给 jsep 处理。
 */
const KNOWN_ESCAPES = new Set([
	"\\",
	'"',
	"'",
	"n",
	"r",
	"t",
	"b",
	"f",
	"v",
	"0",
	"u",
	"x",
]);

function normalizeStringEscapes(source: string): string {
	let out = "";
	let quote: string | null = null;
	for (let index = 0; index < source.length; index++) {
		const char = source[index];
		if (quote === null) {
			out += char;
			if (char === '"' || char === "'") quote = char;
			continue;
		}
		if (char === "\\") {
			const next = source[index + 1] ?? "";
			out += KNOWN_ESCAPES.has(next) ? char : "\\\\";
			continue;
		}
		out += char;
		if (char === quote) quote = null;
	}
	return out;
}

const ALLOWED_BINARY = new Set<string>(BINARY_OPERATORS);
const ALLOWED_UNARY = new Set<string>(UNARY_OPERATORS);

export type ExpressionParseResult =
	| { readonly ok: true; readonly node: ExprNode }
	| { readonly ok: false; readonly error: string };

/** 解析失败时的错误信息（不含堆栈，可直接展示给用户与回灌给 AI） */
function fail(message: string): ExpressionParseResult {
	return { ok: false, error: message };
}

/** 规范化二元运算符：别名归一后必须在白名单内 */
function normalizeBinaryOperator(operator: string): BinaryOperator | null {
	const normalized = OPERATOR_ALIASES[operator] ?? operator;
	return ALLOWED_BINARY.has(normalized) ? (normalized as BinaryOperator) : null;
}

/** 把 jsep 节点转换为受控 AST；不支持的节点抛错由调用方转成 Result */
function toNode(node: JsepNode): ExprNode {
	switch (node.type) {
		case "Literal": {
			// 字面量只接受 JSON 可表达类型，RegExp 等一律拒绝
			const { value } = node;
			if (
				value === null ||
				typeof value === "string" ||
				typeof value === "number" ||
				typeof value === "boolean"
			) {
				return { type: "literal", value };
			}
			throw new Error("不支持的常量类型");
		}
		case "Identifier":
			return { type: "field", key: node.name ?? "" };
		case "UnaryExpression": {
			const operator = node.operator ?? "";
			if (!ALLOWED_UNARY.has(operator) || !node.argument) {
				throw new Error(`不支持的运算符「${operator}」`);
			}
			return {
				type: "unary",
				operator: operator as UnaryOperator,
				argument: toNode(node.argument),
			};
		}
		case "BinaryExpression": {
			const raw = node.operator ?? "";
			const operator = normalizeBinaryOperator(raw);
			if (!operator || !node.left || !node.right) {
				throw new Error(`不支持的运算符「${raw}」`);
			}
			return {
				type: "binary",
				operator,
				left: toNode(node.left),
				right: toNode(node.right),
			};
		}
		case "CallExpression": {
			// callee 必须是函数名标识符，绝不接受成员调用（a.b(...)）
			if (node.callee?.type !== "Identifier") {
				throw new Error("只允许直接调用函数，不支持成员调用");
			}
			return {
				type: "call",
				name: (node.callee.name ?? "").toUpperCase(),
				args: (node.arguments ?? []).map(toNode),
			};
		}
		case "ConditionalExpression":
			if (!node.test || !node.consequent || !node.alternate) {
				throw new Error("三元表达式不完整");
			}
			return {
				type: "conditional",
				test: toNode(node.test),
				consequent: toNode(node.consequent),
				alternate: toNode(node.alternate),
			};
		case "MemberExpression":
			throw new Error("不支持属性访问（如 a.b）");
		case "ArrayExpression":
			throw new Error("不支持数组字面量");
		case "ThisExpression":
			throw new Error("不支持 this");
		default:
			throw new Error(`不支持的语法节点「${node.type}」`);
	}
}

/**
 * 解析公式文本为受控 AST
 * 空文本不视为合法表达式，调用方应在需要时自行跳过空值
 */
export function parseExpression(text: string): ExpressionParseResult {
	const source = text.trim();
	if (!source) return fail("表达式为空");
	let parsed: JsepNode;
	try {
		parsed = jsepParser(normalizeStringEscapes(source));
	} catch (error) {
		return fail(error instanceof Error ? error.message : "表达式语法错误");
	}
	try {
		return { ok: true, node: toNode(parsed) };
	} catch (error) {
		return fail(error instanceof Error ? error.message : "表达式不合法");
	}
}

/** 语法校验便捷函数：仅判断是否可解析 */
export function isParseableExpression(text: string): boolean {
	return parseExpression(text).ok;
}
