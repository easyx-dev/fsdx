/**
 * 函数实现共用工具：参数展平、数值筛选、定义构造简写
 */

import type { FunctionCategory, FunctionDef } from "../registry";
import { ExpressionError, type ExprValue, isBlank, toNumber } from "../value";

/** 定义构造简写：固定参数个数 */
export function fixed(
	name: string,
	category: FunctionCategory,
	args: number,
	impl: FunctionDef["impl"],
): FunctionDef {
	return { name, category, minArgs: args, maxArgs: args, impl };
}

/** 定义构造简写：参数个数区间 */
export function ranged(
	name: string,
	category: FunctionCategory,
	minArgs: number,
	maxArgs: number,
	impl: FunctionDef["impl"],
): FunctionDef {
	return { name, category, minArgs, maxArgs, impl };
}

/** 定义构造简写：可变参数 */
export function variadic(
	name: string,
	category: FunctionCategory,
	minArgs: number,
	impl: FunctionDef["impl"],
): FunctionDef {
	return {
		name,
		category,
		minArgs,
		maxArgs: Number.POSITIVE_INFINITY,
		impl,
	};
}

/** 展平一层数组参数：让 SUM(LIST) 与 SUM(1, 2, 3) 都成立 */
export function flattenArgs(args: readonly unknown[]): unknown[] {
	const out: unknown[] = [];
	for (const arg of args) {
		if (Array.isArray(arg)) out.push(...arg);
		else out.push(arg);
	}
	return out;
}

/**
 * 提取数值集合：跳过空值与不可转换文本（对齐 Excel 的「文本不计入」）
 * 注意与 toNumber 的区别——toNumber 把不可转换值判为 NaN，这里直接剔除
 */
export function numericItems(args: readonly unknown[]): number[] {
	const out: number[] = [];
	for (const item of flattenArgs(args)) {
		if (isBlank(item)) continue;
		const num = toNumber(item);
		if (!Number.isNaN(num)) out.push(num);
	}
	return out;
}

/** 要求参数存在且非空，否则抛结构化错误 */
export function requireArg(
	args: readonly unknown[],
	index: number,
	label: string,
): unknown {
	const value = args[index];
	if (value === undefined) {
		throw new ExpressionError("missing_arg", `缺少参数「${label}」`);
	}
	return value;
}

/** 参数取值并视为表达式值：AST 求值产出的必然是 JSON 原生类型，故可直接断言 */
export function valueArg(
	args: readonly unknown[],
	index: number,
	label: string,
): ExprValue {
	return requireArg(args, index, label) as ExprValue;
}

/** 数值参数：要求可转换 */
export function numericArg(
	args: readonly unknown[],
	index: number,
	label: string,
): number {
	const num = toNumber(requireArg(args, index, label));
	if (Number.isNaN(num)) {
		throw new ExpressionError("not_a_number", `「${label}」不是有效数值`);
	}
	return num;
}

/** Excel 日期格式记号 → dayjs 记号（仅覆盖常见组合，mm 一律按月份处理） */
export function translateDateFormat(format: string): string {
	return format
		.replace(/yyyy/gi, "YYYY")
		.replace(/yy/gi, "YY")
		.replace(/dd/gi, "DD")
		.replace(/hh/gi, "HH")
		.replace(/ss/gi, "SS")
		.replace(/mm/g, "MM");
}

/** 时间单位归一：接受 Excel 的 y/m/d 与中英文单位写法 */
export function normalizeDateUnit(unit: unknown): string {
	const text = String(unit ?? "")
		.trim()
		.toLowerCase();
	switch (text) {
		case "y":
		case "year":
		case "years":
		case "年":
			return "year";
		case "m":
		case "month":
		case "months":
		case "月":
			return "month";
		case "d":
		case "day":
		case "days":
		case "天":
		case "日":
			return "day";
		case "h":
		case "hour":
		case "hours":
		case "时":
		case "小时":
			return "hour";
		case "mi":
		case "minute":
		case "minutes":
		case "分":
		case "分钟":
			return "minute";
		case "s":
		case "second":
		case "seconds":
		case "秒":
			return "second";
		default:
			throw new ExpressionError("bad_unit", `不支持的时间单位「${text}」`);
	}
}
