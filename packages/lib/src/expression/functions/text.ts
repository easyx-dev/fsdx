/**
 * 文本类函数：对齐 Excel 的常用子集
 * 位置类参数（MID/REPLACE/FIND/SEARCH）遵循 Excel 的 1 起算约定
 */

import dayjs from "dayjs";
import type { FunctionDef } from "../registry";
import { ExpressionError, requireNumber, toText } from "../value";
import {
	fixed,
	ranged,
	requireArg,
	translateDateFormat,
	variadic,
} from "./shared";

/** Excel 位置参数转 JS 下标，并做下界钳制 */
function toIndex(value: unknown, label: string, minimum: number): number {
	const index = requireNumber(value, label);
	return Math.max(minimum, Math.trunc(index));
}

/** TEXT 的数值分支：按小数点位数或百分号格式化 */
function formatNumber(value: unknown, format: string): string {
	const num = requireNumber(value, "值");
	if (format.includes("%")) {
		const decimals = format.split(".")[1]?.replace(/\D/g, "").length ?? 0;
		return `${(num * 100).toFixed(decimals)}%`;
	}
	const decimals = format.split(".")[1]?.replace(/\D/g, "").length ?? 0;
	const fixedText = num.toFixed(decimals);
	if (/[#0],[#0]/.test(format)) {
		const [intPart, decimalPart] = fixedText.split(".");
		const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
		return decimalPart ? `${grouped}.${decimalPart}` : grouped;
	}
	return fixedText;
}

export const TEXT_FUNCTIONS: readonly FunctionDef[] = [
	variadic("CONCAT", "text", 1, (args) => args.map(toText).join("")),
	fixed("LEFT", "text", 2, (args) =>
		toText(requireArg(args, 0, "文本")).slice(0, toIndex(args[1], "长度", 0)),
	),
	ranged("RIGHT", "text", 1, 2, (args) => {
		const text = toText(requireArg(args, 0, "文本"));
		const length = args.length > 1 ? toIndex(args[1], "长度", 0) : 1;
		return length === 0 ? "" : text.slice(-length);
	}),
	fixed("MID", "text", 3, (args) => {
		const text = toText(requireArg(args, 0, "文本"));
		const start = toIndex(args[1], "起始位置", 1) - 1;
		const length = toIndex(args[2], "长度", 0);
		return text.slice(start, start + length);
	}),
	fixed("LEN", "text", 1, (args) => toText(requireArg(args, 0, "文本")).length),
	fixed("UPPER", "text", 1, (args) =>
		toText(requireArg(args, 0, "文本")).toUpperCase(),
	),
	fixed("LOWER", "text", 1, (args) =>
		toText(requireArg(args, 0, "文本")).toLowerCase(),
	),
	fixed("TRIM", "text", 1, (args) =>
		toText(requireArg(args, 0, "文本")).trim(),
	),
	fixed("REPLACE", "text", 4, (args) => {
		const text = toText(requireArg(args, 0, "文本"));
		const start = toIndex(args[1], "起始位置", 1) - 1;
		const length = toIndex(args[2], "长度", 0);
		return text.slice(0, start) + toText(args[3]) + text.slice(start + length);
	}),
	fixed("SUBSTITUTE", "text", 3, (args) => {
		const text = toText(requireArg(args, 0, "文本"));
		const target = toText(requireArg(args, 1, "被替换文本"));
		if (!target) return text;
		return text.split(target).join(toText(args[2]));
	}),
	fixed("FIND", "text", 2, (args) => {
		const needle = toText(requireArg(args, 0, "查找文本"));
		const text = toText(requireArg(args, 1, "被查找文本"));
		const index = text.indexOf(needle);
		if (index < 0) {
			throw new ExpressionError("not_found", `未找到「${needle}」`);
		}
		return index + 1;
	}),
	fixed("SEARCH", "text", 2, (args) => {
		const needle = toText(requireArg(args, 0, "查找文本")).toLowerCase();
		const text = toText(requireArg(args, 1, "被查找文本")).toLowerCase();
		const index = text.indexOf(needle);
		if (index < 0) {
			throw new ExpressionError("not_found", `未找到「${needle}」`);
		}
		return index + 1;
	}),
	fixed("EXACT", "text", 2, (args) => {
		const left = toText(requireArg(args, 0, "文本1"));
		const right = toText(requireArg(args, 1, "文本2"));
		return left === right;
	}),
	/**
	 * TEXT(value, format)：格式串含日期记号时按日期格式化，否则按数值格式化
	 * 这是 Excel TEXT 的常用子集，不是完整实现（未支持自定义节、条件格式段）
	 */
	fixed("TEXT", "text", 2, (args) => {
		const format = toText(requireArg(args, 1, "格式"));
		const dateLike = /y{2,4}|d{2}|h{2}|s{2}|m{2}/i.test(format);
		if (dateLike) {
			const parsed = dayjs(toText(requireArg(args, 0, "值")));
			if (!parsed.isValid()) {
				throw new ExpressionError(
					"invalid_date",
					"值不是有效日期，无法按日期格式输出",
				);
			}
			return parsed.format(translateDateFormat(format));
		}
		return formatNumber(args[0], format);
	}),
];
