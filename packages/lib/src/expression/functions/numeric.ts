/**
 * 数值类函数：对齐 Excel 的舍入语义（半值远离 0、ROUNDUP 远离 0、ROUNDDOWN 朝 0）
 * JS 的 Math.round 与 toFixed 在负数与浮点边界上与 Excel 不一致，故显式实现
 */

import type { FunctionDef } from "../registry";
import { ExpressionError } from "../value";
import {
	numericArg,
	numericItems,
	ranged,
	requireArg,
	variadic,
} from "./shared";

/** 舍入模式 */
type RoundMode = "half" | "up" | "down";

/** 按指定小数位舍入：先放大到整数域再取整，规避浮点误差 */
function roundTo(value: number, digits: number, mode: RoundMode): number {
	const factor = 10 ** Math.trunc(digits);
	const scaled = value * factor;
	const magnitude = Math.abs(scaled);
	const rounded =
		mode === "half"
			? Math.floor(magnitude + 0.5)
			: mode === "up"
				? Math.ceil(magnitude)
				: Math.floor(magnitude);
	return (Math.sign(scaled) * rounded) / factor;
}

export const NUMERIC_FUNCTIONS: readonly FunctionDef[] = [
	ranged("ABS", "number", 1, 1, (args) =>
		Math.abs(numericArg(args, 0, "数值")),
	),
	ranged("ROUND", "number", 1, 2, (args) =>
		roundTo(
			numericArg(args, 0, "数值"),
			args.length > 1 ? numericArg(args, 1, "小数位") : 0,
			"half",
		),
	),
	ranged("ROUNDUP", "number", 1, 2, (args) =>
		roundTo(
			numericArg(args, 0, "数值"),
			args.length > 1 ? numericArg(args, 1, "小数位") : 0,
			"up",
		),
	),
	ranged("ROUNDDOWN", "number", 1, 2, (args) =>
		roundTo(
			numericArg(args, 0, "数值"),
			args.length > 1 ? numericArg(args, 1, "小数位") : 0,
			"down",
		),
	),
	// Excel INT 是向下取整（朝 -∞），与截断不同
	ranged("INT", "number", 1, 1, (args) =>
		Math.floor(numericArg(args, 0, "数值")),
	),
	ranged("FLOOR", "number", 1, 2, (args) => {
		const value = numericArg(args, 0, "数值");
		const significance = args.length > 1 ? numericArg(args, 1, "基数") : 1;
		if (significance === 0) return 0;
		return Math.floor(value / significance) * significance;
	}),
	ranged("CEILING", "number", 1, 2, (args) => {
		const value = numericArg(args, 0, "数值");
		const significance = args.length > 1 ? numericArg(args, 1, "基数") : 1;
		if (significance === 0) return 0;
		return Math.ceil(value / significance) * significance;
	}),
	ranged("TRUNC", "number", 1, 2, (args) => {
		const value = numericArg(args, 0, "数值");
		const digits = args.length > 1 ? numericArg(args, 1, "小数位") : 0;
		const factor = 10 ** Math.trunc(digits);
		return Math.trunc(value * factor) / factor;
	}),
	// Excel MOD 的结果符号跟随除数
	ranged("MOD", "number", 2, 2, (args) => {
		const dividend = numericArg(args, 0, "数值");
		const divisor = numericArg(args, 1, "除数");
		if (divisor === 0) {
			throw new ExpressionError("div_by_zero", "除数不能为 0");
		}
		return ((dividend % divisor) + divisor) % divisor;
	}),
	ranged("POWER", "number", 2, 2, (args) => {
		const base = numericArg(args, 0, "底数");
		const exponent = numericArg(args, 1, "指数");
		return base ** exponent;
	}),
	ranged("SQRT", "number", 1, 1, (args) => {
		const value = numericArg(args, 0, "数值");
		if (value < 0) {
			throw new ExpressionError("negative_sqrt", "负数不能开平方");
		}
		return Math.sqrt(value);
	}),
	ranged("SIGN", "number", 1, 1, (args) =>
		Math.sign(numericArg(args, 0, "数值")),
	),
	variadic("PRODUCT", "number", 1, (args) => {
		const items = numericItems(args);
		if (items.length === 0) return 0;
		return items.reduce((product, item) => product * item, 1);
	}),
	// MROUND：舍入到指定基数（半值远离 0）
	ranged("MROUND", "number", 2, 2, (args) => {
		const value = numericArg(args, 0, "数值");
		const multiple = numericArg(args, 1, "基数");
		if (multiple === 0) return 0;
		const quotient = value / multiple;
		const rounded = Math.sign(quotient) * Math.floor(Math.abs(quotient) + 0.5);
		return rounded * multiple;
	}),
	// 高精度取整包装：避免大数直接相减产生的精度漂移
	ranged("PRECISE", "number", 1, 1, (args) => {
		const value = requireArg(args, 0, "数值");
		return Number(Number(value).toPrecision(15));
	}),
];
