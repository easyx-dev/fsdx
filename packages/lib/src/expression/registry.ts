/**
 * 函数注册表：仅白名单内的函数可被公式调用
 *
 * 不与 @formulajs/formulajs 的全量导出直接对接——那会一次性暴露 399 个函数，
 * 其中大量语义（日期返回 Date 对象、区域参数、错误值）与本引擎的值模型不一致。
 * 采用显式注册 + 受限绑定，保证每个暴露出去的函数都有确定的语义与参数约束。
 */

import { ExpressionError, type ExprValue } from "./value";

/** 函数分类：与 AI 契约中的函数清单分组一致 */
export const FUNCTION_CATEGORIES = [
	"text",
	"number",
	"date",
	"logic",
	"aggregate",
	"validate",
	"person",
	"array",
] as const;
export type FunctionCategory = (typeof FUNCTION_CATEGORIES)[number];

/** 人员上下文：人员类函数的取值来源，由宿主注入 */
export interface PersonContext {
	/** 当前用户 refId */
	userId?: string;
	/** 当前用户主部门 refId */
	deptId?: string;
	/** 当前用户所属组织 refId */
	orgId?: string;
	/** 当前用户直属上级 refId */
	leaderId?: string;
	/** 指定部门的负责人 refId（按部门 id 查询，由宿主提供解析器更灵活，这里留空表示不可用） */
	departmentLeaders?: Readonly<Record<string, string>>;
}

/** 函数执行上下文 */
export interface FunctionContext {
	readonly person?: PersonContext;
}

/** 函数定义 */
export interface FunctionDef {
	readonly name: string;
	readonly category: FunctionCategory;
	/** 最少参数个数 */
	readonly minArgs: number;
	/** 最多参数个数（可变参数用 Number.POSITIVE_INFINITY） */
	readonly maxArgs: number;
	readonly impl: (args: readonly unknown[], ctx: FunctionContext) => ExprValue;
}

/** 函数注册表 */
export interface FunctionRegistry {
	has(name: string): boolean;
	get(name: string): FunctionDef | undefined;
	list(): readonly FunctionDef[];
}

/**
 * 由函数定义列表构建注册表
 * 同名重复注册直接抛错——避免「后注册静默覆盖」导致线上行为与代码不符
 */
export function createFunctionRegistry(
	defs: readonly FunctionDef[],
): FunctionRegistry {
	const table = new Map<string, FunctionDef>();
	for (const def of defs) {
		const name = def.name.toUpperCase();
		if (table.has(name)) {
			throw new Error(`函数「${name}」重复注册`);
		}
		table.set(name, { ...def, name });
	}
	return {
		has: (name) => table.has(name.toUpperCase()),
		get: (name) => table.get(name.toUpperCase()),
		list: () => [...table.values()],
	};
}

/** 按定义校验参数个数后调用；参数个数不符抛结构化错误 */
export function callFunction(
	def: FunctionDef,
	args: readonly unknown[],
	ctx: FunctionContext,
): ExprValue {
	if (args.length < def.minArgs || args.length > def.maxArgs) {
		const expected =
			def.maxArgs === Number.POSITIVE_INFINITY
				? `至少 ${def.minArgs} 个`
				: def.minArgs === def.maxArgs
					? `${def.minArgs} 个`
					: `${def.minArgs}–${def.maxArgs} 个`;
		throw new ExpressionError(
			"bad_arity",
			`函数「${def.name}」需要 ${expected}参数，实际 ${args.length} 个`,
		);
	}
	return def.impl(args, ctx);
}
