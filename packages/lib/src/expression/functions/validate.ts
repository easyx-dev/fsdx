/**
 * 校验类函数：类型判定与正则，供公式做前置判断
 *
 * REGEXMATCH / REGEXEXTRACT 的模式来自表单设计者而非终端用户，
 * 仍在实现侧限制模式长度（<=200）并捕获编译异常，避免非法模式打断渲染。
 */

import dayjs from "dayjs";
import type { FunctionDef } from "../registry";
import { ExpressionError, isBlank, toNumber, toText } from "../value";
import { fixed, valueArg } from "./shared";

const MAX_PATTERN_LENGTH = 200;

function compilePattern(pattern: unknown): RegExp {
	const source = toText(pattern);
	if (!source) {
		throw new ExpressionError("empty_pattern", "正则模式不能为空");
	}
	if (source.length > MAX_PATTERN_LENGTH) {
		throw new ExpressionError("pattern_too_long", "正则模式过长");
	}
	try {
		return new RegExp(source);
	} catch {
		throw new ExpressionError("bad_pattern", `正则模式不合法：${source}`);
	}
}

export const VALIDATE_FUNCTIONS: readonly FunctionDef[] = [
	fixed("ISNUMBER", "validate", 1, (args) => {
		const value = valueArg(args, 0, "值");
		return !isBlank(value) && !Number.isNaN(toNumber(value));
	}),
	fixed("ISTEXT", "validate", 1, (args) => typeof args[0] === "string"),
	fixed("ISBLANK", "validate", 1, (args) => isBlank(args[0])),
	fixed("ISDATE", "validate", 1, (args) => {
		const value = valueArg(args, 0, "值");
		if (isBlank(value)) return false;
		return dayjs(toText(value)).isValid();
	}),
	fixed("REGEXMATCH", "validate", 2, (args) =>
		compilePattern(args[1]).test(toText(valueArg(args, 0, "文本"))),
	),
	// 未命中返回 null 而非空串，便于与「命中空分组」区分
	fixed("REGEXEXTRACT", "validate", 2, (args) => {
		const matched = toText(valueArg(args, 0, "文本")).match(
			compilePattern(args[1]),
		);
		return matched ? (matched[1] ?? matched[0]) : null;
	}),
];
