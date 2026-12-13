/**
 * 表达式值模型：统一 JSON 原生类型（string / number / boolean / null 及数组）
 *
 * 为什么日期用字符串而非 Date 对象：字段数据最终落在 jsonb，
 * Date 对象无法无损存库；日期一律以 ISO 字符串表达，运算时经 dayjs 解析。
 * 这与 @formulajs/formulajs 的差异（它返回 Date 对象）正是适配层存在的原因。
 */

import dayjs, { type Dayjs } from "dayjs";

/** 表达式求值中会出现的值 */
export type ExprValue =
	| string
	| number
	| boolean
	| null
	| readonly string[]
	| readonly number[];

/** 表达式求值错误：code 便于 lint / 前端分类展示，message 面向用户 */
export class ExpressionError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "ExpressionError";
		this.code = code;
	}
}

/** 空值判定：null / undefined / 空字符串视为空 */
export function isBlank(value: unknown): boolean {
	return (
		value === null ||
		value === undefined ||
		(typeof value === "string" && value.trim() === "")
	);
}

/**
 * 数值化：遵循 Excel 的宽松规则
 * 空值 → 0；布尔 → 1/0；数值字符串 → 数值；不可转换 → NaN
 */
export function toNumber(value: unknown): number {
	if (typeof value === "number") return value;
	if (typeof value === "boolean") return value ? 1 : 0;
	if (value === null || value === undefined) return 0;
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (!trimmed) return 0;
		const parsed = Number(trimmed);
		return Number.isNaN(parsed) ? Number.NaN : parsed;
	}
	if (Array.isArray(value)) {
		// 数组参与数值运算时取首元素，与 Excel 对单元格区域的隐式转换不同，
		// 这里选择「求和」更符合直觉，聚合类函数另有显式实现
		return value.reduce<number>((sum, item) => sum + toNumber(item), 0);
	}
	return Number.NaN;
}

/** 数值化并要求可转换，否则抛结构化错误 */
export function requireNumber(value: unknown, label: string): number {
	const num = toNumber(value);
	if (Number.isNaN(num)) {
		throw new ExpressionError("not_a_number", `「${label}」不是有效数值`);
	}
	return num;
}

/** 文本化：布尔输出 Excel 大写形态，空值输出空串 */
export function toText(value: unknown): string {
	if (value === null || value === undefined) return "";
	if (typeof value === "string") return value;
	if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
	if (typeof value === "number") return String(value);
	if (Array.isArray(value)) return value.map(toText).join(",");
	return String(value);
}

/** 布尔化：空与 "0"/"FALSE" 为假，其余非空为真 */
export function toBoolean(value: unknown): boolean {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (value === null || value === undefined) return false;
	if (typeof value === "string") {
		const text = value.trim().toUpperCase();
		if (!text || text === "0" || text === "FALSE") return false;
		return true;
	}
	if (Array.isArray(value)) return value.length > 0;
	return true;
}

/** 日期解析：接受 ISO 日期/时间字符串、时间戳与数字（Excel 序列号按天） */
export function toDayjs(value: unknown, label: string): Dayjs {
	if (value === null || value === undefined || value === "") {
		throw new ExpressionError("empty_date", `「${label}」为空，无法作为日期`);
	}
	if (typeof value === "number") {
		// Excel 序列号：以 1899-12-30 为原点（与 Excel 惯例一致）
		return dayjs("1899-12-30").add(Math.round(value), "day");
	}
	const parsed = dayjs(String(value));
	if (!parsed.isValid()) {
		throw new ExpressionError("invalid_date", `「${label}」不是有效日期`);
	}
	return parsed;
}

/** Dayjs → 规范存储形态：纯日期输出 YYYY-MM-DD，含时间输出 ISO 分钟精度 */
export function fromDayjs(value: Dayjs): string {
	return value.format(
		value.hour() === 0 && value.minute() === 0 && value.second() === 0
			? "YYYY-MM-DD"
			: "YYYY-MM-DD HH:mm:ss",
	);
}

/** 比较：同为数值语义时按数值比，否则按文本比（Excel 的隐式转换口径） */
export function compareValues(left: unknown, right: unknown): number {
	const leftNum = toNumber(left);
	const rightNum = toNumber(right);
	const bothNumeric = !Number.isNaN(leftNum) && !Number.isNaN(rightNum);
	if (bothNumeric)
		return leftNum === rightNum ? 0 : leftNum < rightNum ? -1 : 1;
	const leftText = toText(left);
	const rightText = toText(right);
	if (leftText === rightText) return 0;
	return leftText < rightText ? -1 : 1;
}
