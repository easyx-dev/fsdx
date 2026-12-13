/**
 * 日期时间类函数：值模型为 ISO 字符串，运算经 dayjs
 *
 * DATEDIF 的「整单位差」口径与 Excel 一致（不足一个单位不计）：
 * DATEDIF("2026-01-31", "2026-02-01", "m") = 0，而非四舍五入的 1
 */

import dayjs from "dayjs";
import type { FunctionDef } from "../registry";
import { fromDayjs, toDayjs } from "../value";
import {
	fixed,
	normalizeDateUnit,
	numericArg,
	ranged,
	requireArg,
	translateDateFormat,
} from "./shared";

/** 取第 index 个日期参数 */
function dateArg(args: readonly unknown[], index: number, label: string) {
	return toDayjs(requireArg(args, index, label), label);
}

export const DATETIME_FUNCTIONS: readonly FunctionDef[] = [
	fixed("NOW", "date", 0, () => fromDayjs(dayjs())),
	fixed("TODAY", "date", 0, () => dayjs().format("YYYY-MM-DD")),
	fixed("YEAR", "date", 1, (args) => dateArg(args, 0, "日期").year()),
	fixed("MONTH", "date", 1, (args) => dateArg(args, 0, "日期").month() + 1),
	fixed("DAY", "date", 1, (args) => dateArg(args, 0, "日期").date()),
	fixed("HOUR", "date", 1, (args) => dateArg(args, 0, "时间").hour()),
	fixed("MINUTE", "date", 1, (args) => dateArg(args, 0, "时间").minute()),
	fixed("SECOND", "date", 1, (args) => dateArg(args, 0, "时间").second()),
	// Excel WEEKDAY 默认 1=周日 … 7=周六
	fixed("WEEKDAY", "date", 1, (args) => dateArg(args, 0, "日期").day() + 1),
	// DAYS(end, start)：与 Excel 参数顺序一致（终止在前）
	fixed("DAYS", "date", 2, (args) =>
		dateArg(args, 0, "终止日期").diff(dateArg(args, 1, "起始日期"), "day"),
	),
	fixed("DATEADD", "date", 3, (args) => {
		const base = dateArg(args, 0, "日期");
		const amount = numericArg(args, 1, "数量");
		const unit = normalizeDateUnit(args[2]) as
			| "year"
			| "month"
			| "day"
			| "hour"
			| "minute"
			| "second";
		return fromDayjs(base.add(Math.trunc(amount), unit));
	}),
	// 整单位差：不足一个单位不计
	fixed("DATEDIF", "date", 3, (args) => {
		const start = dateArg(args, 0, "起始日期");
		const end = dateArg(args, 1, "终止日期");
		const unit = normalizeDateUnit(args[2]);
		if (end.isBefore(start)) {
			return 0;
		}
		switch (unit) {
			case "year":
				return end.diff(start, "year");
			case "month":
				return end.diff(start, "month");
			case "day":
				return end.diff(start, "day");
			case "hour":
				return end.diff(start, "hour");
			case "minute":
				return end.diff(start, "minute");
			default:
				return end.diff(start, "second");
		}
	}),
	ranged("EDATE", "date", 2, 2, (args) => {
		const base = dateArg(args, 0, "日期");
		const months = numericArg(args, 1, "月数");
		return fromDayjs(base.add(Math.trunc(months), "month"));
	}),
	ranged("EOMONTH", "date", 1, 2, (args) => {
		const base = dateArg(args, 0, "日期");
		const months = args.length > 1 ? numericArg(args, 1, "月数") : 0;
		return base
			.add(Math.trunc(months), "month")
			.endOf("month")
			.format("YYYY-MM-DD");
	}),
	// 按指定格式输出日期文本；只接受日期语义的格式串
	fixed("FORMATDATE", "date", 2, (args) => {
		const base = dateArg(args, 0, "日期");
		const format = String(requireArg(args, 1, "格式"));
		return base.format(translateDateFormat(format));
	}),
];
