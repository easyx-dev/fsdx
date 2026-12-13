/**
 * 聚合类函数：SUM / AVERAGE / COUNT / MIN / MAX 与条件聚合
 *
 * 口径与 Excel 对齐：文本与空值不计入数值聚合；
 * AVERAGE 在区域内无数值时返回错误（Excel 为 #DIV/0!）。
 * 条件聚合的 criteria 支持比较前缀（>= / <= / <> / > / < / =），
 * 不支持通配符（* / ?）——需要模糊匹配时用 REGEXMATCH。
 */

import type { FunctionDef } from "../registry";
import {
	compareValues,
	ExpressionError,
	isBlank,
	toNumber,
	toText,
} from "../value";
import {
	fixed,
	flattenArgs,
	numericItems,
	ranged,
	requireArg,
	variadic,
} from "./shared";

/** 解析 criteria：比较前缀 + 右值，右值可转为数值时按数值比较 */
function matchCriteria(value: unknown, criteria: unknown): boolean {
	const text = toText(criteria).trim();
	const match = /^(>=|<=|<>|>|<|=)?([\s\S]*)$/.exec(text);
	const operator = match?.[1] ?? "=";
	const rawRight = (match?.[2] ?? "").trim();
	const rightNumber = Number(rawRight);
	const right =
		rawRight !== "" && !Number.isNaN(rightNumber) ? rightNumber : rawRight;
	const order = compareValues(value, right);
	switch (operator) {
		case ">":
			return order > 0;
		case ">=":
			return order >= 0;
		case "<":
			return order < 0;
		case "<=":
			return order <= 0;
		case "<>":
			return order !== 0;
		default:
			return order === 0;
	}
}

export const AGGREGATE_FUNCTIONS: readonly FunctionDef[] = [
	variadic("SUM", "aggregate", 1, (args) =>
		numericItems(args).reduce((sum, item) => sum + item, 0),
	),
	variadic("AVERAGE", "aggregate", 1, (args) => {
		const items = numericItems(args);
		if (items.length === 0) {
			throw new ExpressionError("no_numbers", "区域内没有可计算的数值");
		}
		return items.reduce((sum, item) => sum + item, 0) / items.length;
	}),
	variadic("COUNT", "aggregate", 1, (args) => numericItems(args).length),
	// COUNTA 统计非空项（含文本）
	variadic(
		"COUNTA",
		"aggregate",
		1,
		(args) => flattenArgs(args).filter((item) => !isBlank(item)).length,
	),
	variadic("MIN", "aggregate", 1, (args) => {
		const items = numericItems(args);
		return items.length === 0 ? 0 : Math.min(...items);
	}),
	variadic("MAX", "aggregate", 1, (args) => {
		const items = numericItems(args);
		return items.length === 0 ? 0 : Math.max(...items);
	}),
	// SUMIF(range, criteria, sum_range?)：sum_range 省略时聚合自身
	ranged("SUMIF", "aggregate", 2, 3, (args) => {
		const range = flattenArgs([requireArg(args, 0, "区域")]);
		const criteria = args[1];
		const sumRange = args.length > 2 ? flattenArgs([args[2]]) : range;
		let total = 0;
		for (let index = 0; index < range.length; index++) {
			if (!matchCriteria(range[index], criteria)) continue;
			const candidate = sumRange[index];
			const num = toNumber(candidate);
			if (!Number.isNaN(num)) total += num;
		}
		return total;
	}),
	// COUNTIF(range, criteria)
	fixed("COUNTIF", "aggregate", 2, (args) => {
		const range = flattenArgs([requireArg(args, 0, "区域")]);
		let count = 0;
		for (const item of range) {
			if (matchCriteria(item, args[1])) count += 1;
		}
		return count;
	}),
];
