/**
 * 逻辑类函数：条件分支与布尔聚合
 * IF 的第三参数可省略——与 Excel 一致，省略时假分支返回 FALSE
 */

import type { FunctionDef } from "../registry";
import { isBlank, toBoolean } from "../value";
import { fixed, valueArg, variadic } from "./shared";

export const LOGICAL_FUNCTIONS: readonly FunctionDef[] = [
	variadic("IF", "logic", 2, (args) => {
		const condition = toBoolean(valueArg(args, 0, "条件"));
		if (condition) return valueArg(args, 1, "真值");
		return args.length > 2 ? valueArg(args, 2, "假值") : false;
	}),
	variadic("AND", "logic", 1, (args) => args.every(toBoolean)),
	variadic("OR", "logic", 1, (args) => args.some(toBoolean)),
	fixed("NOT", "logic", 1, (args) => !toBoolean(valueArg(args, 0, "条件"))),
	// COALESCE：返回第一个非空参数，全部为空时返回 null
	variadic("COALESCE", "logic", 1, (args) => {
		for (let index = 0; index < args.length; index++) {
			if (!isBlank(args[index])) return valueArg(args, index, "值");
		}
		return null;
	}),
	// IFBLANK：空值取替代值，非空原样返回
	fixed("IFBLANK", "logic", 2, (args) => {
		const value = valueArg(args, 0, "值");
		return isBlank(value) ? valueArg(args, 1, "替代值") : value;
	}),
	fixed("TRUE", "logic", 0, () => true),
	fixed("FALSE", "logic", 0, () => false),
];
