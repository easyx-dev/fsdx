/**
 * @formulajs/formulajs 的受限绑定层
 *
 * 只绑定「纯数值/文本入参、返回数字」的函数——这正是 formulajs 与本引擎值模型无冲突的部分。
 * 未绑定其日期与区域类函数：它们返回 Date 对象、依赖单元格区域语义与 Excel 错误值模型，
 * 与本引擎的 JSON 原生值模型不一致（那些能力已由 text/datetime/aggregate 原生实现覆盖）。
 *
 * 每个绑定都经 wrapNumeric 收口：formulajs 可能返回 NaN 或 "#VALUE!" 之类字符串，
 * 这里统一转换为结构化错误，避免把脏值写进表单数据。
 */

import {
	FV,
	IRR,
	LARGE,
	MEDIAN,
	NPV,
	PERCENTILE,
	PMT,
	PV,
	QUARTILE,
	SLN,
	SMALL,
	STDEV,
	SYD,
	VAR,
} from "@formulajs/formulajs";
import type { FunctionDef } from "../registry";
import { ExpressionError } from "../value";
import { numericArg, numericItems, ranged } from "./shared";

/** 收口 formulajs 的返回值：数字放行，NaN 与 Excel 错误串转为结构化错误 */
function wrapNumeric(name: string, result: unknown): number {
	if (typeof result === "number" && !Number.isNaN(result)) return result;
	const text = typeof result === "string" ? result : String(result);
	throw new ExpressionError(
		"formula_error",
		`函数「${name}」计算失败（${text}）`,
	);
}

/** 统计类：首参数为数值区域，其余参数为标量 */
function statsDef(
	name: string,
	argCount: number,
	run: (items: number[], args: readonly unknown[]) => unknown,
): FunctionDef {
	return ranged(name, "aggregate", argCount, argCount, (args) =>
		wrapNumeric(name, run(numericItems([args[0]]), args)),
	);
}

/** 金融类：全部参数为标量数值 */
function financeDef(
	name: string,
	argCount: number,
	run: (...values: number[]) => unknown,
): FunctionDef {
	return ranged(name, "number", argCount, argCount, (args) => {
		const values = Array.from({ length: argCount }, (_unused, index) =>
			numericArg(args, index, `参数${index + 1}`),
		);
		return wrapNumeric(name, run(...values));
	});
}

export const FORMULAJ_S_FUNCTIONS: readonly FunctionDef[] = [
	statsDef("MEDIAN", 1, (items) => MEDIAN(items)),
	statsDef("STDEV.S", 1, (items) => STDEV.S(items)),
	statsDef("STDEV.P", 1, (items) => STDEV.P(items)),
	statsDef("VAR.S", 1, (items) => VAR.S(items)),
	statsDef("VAR.P", 1, (items) => VAR.P(items)),
	statsDef("LARGE", 2, (items, args) =>
		LARGE(items, numericArg(args, 1, "排名")),
	),
	statsDef("SMALL", 2, (items, args) =>
		SMALL(items, numericArg(args, 1, "排名")),
	),
	statsDef("PERCENTILE.INC", 2, (items, args) =>
		PERCENTILE.INC(items, numericArg(args, 1, "分位")),
	),
	statsDef("QUARTILE.INC", 2, (items, args) =>
		QUARTILE.INC(items, numericArg(args, 1, "四分位")),
	),
	financeDef("PMT", 3, PMT as (...values: number[]) => unknown),
	financeDef("FV", 3, FV as (...values: number[]) => unknown),
	financeDef("PV", 3, PV as (...values: number[]) => unknown),
	financeDef("NPV", 2, NPV as (...values: number[]) => unknown),
	financeDef("IRR", 1, IRR as (...values: number[]) => unknown),
	financeDef("SLN", 3, SLN as (...values: number[]) => unknown),
	financeDef("SYD", 4, SYD as (...values: number[]) => unknown),
];
