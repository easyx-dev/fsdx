/**
 * 函数库装配：把各分类函数合并为唯一注册表
 *
 * 导出两个入口：
 * - createFormFunctionRegistry()：新建注册表（测试与需要隔离的场景）
 * - DEFAULT_FUNCTION_REGISTRY：模块级只读实例（业务默认使用；注册表构建后不可变，共享安全）
 */

import {
	createFunctionRegistry,
	type FunctionCategory,
	type FunctionRegistry,
} from "../registry";
import { AGGREGATE_FUNCTIONS } from "./aggregate";
import { DATETIME_FUNCTIONS } from "./datetime";
import { FORMULAJ_S_FUNCTIONS } from "./formulajs";
import { LOGICAL_FUNCTIONS } from "./logical";
import { NUMERIC_FUNCTIONS } from "./numeric";
import { PERSON_FUNCTIONS } from "./person";
import { TEXT_FUNCTIONS } from "./text";
import { VALIDATE_FUNCTIONS } from "./validate";

/** 全部内置函数定义 */
const ALL_FUNCTION_DEFS = [
	...TEXT_FUNCTIONS,
	...NUMERIC_FUNCTIONS,
	...DATETIME_FUNCTIONS,
	...LOGICAL_FUNCTIONS,
	...AGGREGATE_FUNCTIONS,
	...VALIDATE_FUNCTIONS,
	...PERSON_FUNCTIONS,
	...FORMULAJ_S_FUNCTIONS,
];

/** 新建函数注册表 */
export function createFormFunctionRegistry(): FunctionRegistry {
	return createFunctionRegistry(ALL_FUNCTION_DEFS);
}

/** 业务默认使用的只读注册表实例 */
export const DEFAULT_FUNCTION_REGISTRY: FunctionRegistry =
	createFormFunctionRegistry();

/** 函数签名摘要：注入 AI 契约，让模型知道可用函数与其参数个数 */
export interface FunctionSignature {
	readonly name: string;
	readonly category: FunctionCategory;
	readonly minArgs: number;
	readonly maxArgs: number;
}

export function describeFunctionSignatures(): readonly FunctionSignature[] {
	return DEFAULT_FUNCTION_REGISTRY.list().map((def) => ({
		name: def.name,
		category: def.category,
		minArgs: def.minArgs,
		maxArgs: def.maxArgs,
	}));
}

/** 按分类分组的函数名清单（AI prompt 与设计器提示共用） */
export function describeFunctionsByCategory(): Record<
	FunctionCategory,
	string[]
> {
	const grouped: Record<string, string[]> = {};
	for (const def of DEFAULT_FUNCTION_REGISTRY.list()) {
		grouped[def.category] ??= [];
		grouped[def.category].push(def.name);
	}
	return grouped as Record<FunctionCategory, string[]>;
}
