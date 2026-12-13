/**
 * 表达式层测试：解析、打印、求值、安全白名单与函数库口径
 */

import { describe, expect, it } from "vitest";
import {
	DEFAULT_FUNCTION_REGISTRY,
	evaluateExpression,
	parseExpression,
	printExpression,
} from "..";

/** 解析成功时取出节点，失败直接断言失败并给出错误信息 */
function parseOk(text: string) {
	const result = parseExpression(text);
	if (!result.ok) {
		throw new Error(`表达式「${text}」应可解析，实际失败：${result.error}`);
	}
	return result.node;
}

/** 求值并取出值（失败时抛出带 code 的错误便于定位） */
function evalValue(text: string, values: Record<string, unknown> = {}) {
	const result = evaluateExpression(text, {
		values,
		functions: DEFAULT_FUNCTION_REGISTRY,
	});
	if (!result.ok) {
		throw new Error(
			`表达式「${text}」求值失败：${result.code} ${result.error}`,
		);
	}
	return result.value;
}

/** 求值失败时取出错误码 */
function evalError(text: string, values: Record<string, unknown> = {}) {
	const result = evaluateExpression(text, {
		values,
		functions: DEFAULT_FUNCTION_REGISTRY,
	});
	if (result.ok) {
		throw new Error(
			`表达式「${text}」应求值失败，实际得到 ${String(result.value)}`,
		);
	}
	return { code: result.code, message: result.error };
}

/** AST → 文本 → AST 恒等（往返一致性） */
function expectRoundTrip(text: string) {
	const first = parseOk(text);
	const printed = printExpression(first);
	const second = parseOk(printed);
	expect(second).toEqual(first);
	return printed;
}

describe("parseExpression", () => {
	it("支持中文字段名", () => {
		const node = parseOk("金额 + 出差天数");
		expect(node).toEqual({
			type: "binary",
			operator: "+",
			left: { type: "field", key: "金额" },
			right: { type: "field", key: "出差天数" },
		});
	});

	it("运算符优先级遵循 Excel：比较最松、& 紧于比较、+- 紧于 &", () => {
		expect(parseOk("1 + 2 * 3")).toEqual({
			type: "binary",
			operator: "+",
			left: { type: "literal", value: 1 },
			right: {
				type: "binary",
				operator: "*",
				left: { type: "literal", value: 2 },
				right: { type: "literal", value: 3 },
			},
		});
		// a & b = c 应解析为 (a & b) = c
		const compareAfterConcat = parseOk("a & b = c");
		expect(compareAfterConcat.type).toBe("binary");
		expect(compareAfterConcat).toMatchObject({
			operator: "==",
			left: { type: "binary", operator: "&" },
		});
	});

	it("把 = 归一为 ==、<> 归一为 !=", () => {
		expect(parseOk("a = b")).toMatchObject({ operator: "==" });
		expect(parseOk("a <> b")).toMatchObject({ operator: "!=" });
	});

	it("TRUE / FALSE 大写写法识别为布尔字面量而非字段名", () => {
		expect(parseOk("TRUE")).toEqual({ type: "literal", value: true });
		expect(parseOk("FALSE")).toEqual({ type: "literal", value: false });
	});

	it("函数名归一为大写", () => {
		const node = parseOk("if(a > 1, 1, 2)");
		expect(node).toMatchObject({ type: "call", name: "IF" });
	});

	it("拒绝属性访问与数组字面量", () => {
		const member = parseExpression("a.b");
		expect(member).toEqual({ ok: false, error: "不支持属性访问（如 a.b）" });
		const array = parseExpression("[1,2]");
		expect(array).toEqual({ ok: false, error: "不支持数组字面量" });
	});

	it("拒绝位运算与幂运算等不支持的运算符", () => {
		const result = parseExpression("a << 2");
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("<<");
	});

	it("空表达式视为不合法", () => {
		expect(parseExpression("   ")).toEqual({ ok: false, error: "表达式为空" });
	});
});

describe("printExpression", () => {
	it("AST → 文本 → AST 往返一致", () => {
		const samples = [
			"金额 + 出差天数",
			"IF(a > 1, b * 2, c)",
			"a & b & c",
			"a - (b - c)",
			"(a + b) * c",
			"a > 1 && b < 2 || c == 3",
			'DATEDIF(开始, 结束, "d") > 3',
			"a ? b : c",
			"-a * b",
			"!(a && b)",
		];
		for (const sample of samples) {
			expect(() => expectRoundTrip(sample)).not.toThrow();
		}
	});

	it("同优先级右操作数补括号，保证语义不变", () => {
		expect(expectRoundTrip("a - (b - c)")).toBe("a - (b - c)");
		expect(expectRoundTrip("(a + b) * c")).toBe("(a + b) * c");
	});

	it("字符串字面量加双引号，布尔输出大写", () => {
		expect(expectRoundTrip('"文本" & TRUE')).toBe('"文本" & TRUE');
	});
});

describe("evaluateExpression", () => {
	it("数值运算与中文字段取值", () => {
		expect(evalValue("金额 * 2 + 10", { 金额: 5 })).toBe(20);
	});

	it("& 拼接文本，空字段按空串处理", () => {
		expect(evalValue('姓名 & "-" & 部门', { 姓名: "张三" })).toBe("张三-");
	});

	it("比较运算按数值语义", () => {
		expect(evalValue("金额 > 100", { 金额: "150" })).toBe(true);
		expect(evalValue("金额 >= 100 && 金额 <= 200", { 金额: 150 })).toBe(true);
	});

	it("未填写的字段视为空值而非错误", () => {
		expect(evalValue("未填字段")).toBe(null);
		expect(evalValue("IF(未填字段, 1, 2)")).toBe(2);
	});

	it("IF 省略假分支时返回 FALSE", () => {
		expect(evalValue("IF(a > 1, 1)", { a: 0 })).toBe(false);
	});

	it("逻辑运算短路，右侧错误不被触发", () => {
		expect(evalValue("FALSE && 1 / 0")).toBe(false);
		expect(evalValue("TRUE || 1 / 0")).toBe(true);
	});

	it("除数为 0 返回结构化错误", () => {
		expect(evalError("1 / 0").code).toBe("div_by_zero");
	});

	it("文本参与数值运算时报类型错误", () => {
		const error = evalError("金额 * 2", { 金额: "abc" });
		expect(error.code).toBe("not_a_number");
		expect(error.message).toContain("金额 * 2");
	});

	it("未知函数返回结构化错误", () => {
		expect(evalError("NOSUCHFN(1)").code).toBe("unknown_function");
	});

	it("三元表达式按条件分支", () => {
		expect(evalValue('金额 > 100 ? "大额" : "小额"', { 金额: 200 })).toBe(
			"大额",
		);
	});
});

describe("函数库", () => {
	it("SUM 忽略文本与空值", () => {
		expect(evalValue('SUM(1, "2", "abc", 3)')).toBe(6);
	});

	it("AVERAGE 在无数值时返回结构化错误", () => {
		expect(evalError('AVERAGE("abc")').code).toBe("no_numbers");
	});

	it("DATEDIF 按整单位差计算", () => {
		expect(evalValue('DATEDIF("2026-01-01", "2026-01-31", "d")')).toBe(30);
		// 不足一个月不计
		expect(evalValue('DATEDIF("2026-01-31", "2026-02-01", "m")')).toBe(0);
	});

	it("DATEADD 按中文单位推进日期", () => {
		expect(evalValue('DATEADD("2026-01-31", 1, "月")')).toBe("2026-02-28");
	});

	it("ROUND 采用半值远离 0 的 Excel 口径", () => {
		expect(evalValue("ROUND(2.5, 0)")).toBe(3);
		expect(evalValue("ROUND(-2.5, 0)")).toBe(-3);
	});

	it("MOD 结果符号跟随除数", () => {
		expect(evalValue("MOD(-3, 2)")).toBe(1);
	});

	it("TEXT 支持数值小数位与百分比", () => {
		expect(evalValue('TEXT(1234.5, "0.00")')).toBe("1234.50");
		expect(evalValue('TEXT(0.256, "0.0%")')).toBe("25.6%");
	});

	it("REGEXMATCH / REGEXEXTRACT 可用", () => {
		expect(evalValue('REGEXMATCH("a1b2", "\\d")')).toBe(true);
		expect(evalValue('REGEXEXTRACT("订单A123", "A(\\d+)")')).toBe("123");
	});

	it("字符串中的单反斜杠按 Excel 习惯保留（不被当作转义丢弃）", () => {
		// 直接写单反斜杠与写双反斜杠必须等价
		expect(evalValue('REGEXMATCH("a1b2", "\\d")')).toBe(
			evalValue('REGEXMATCH("a1b2", "\\\\d")'),
		);
		expect(evalValue('"a\\nb"')).toBe("a\nb");
	});

	it("SUMIF 按条件前缀聚合", () => {
		expect(evalValue('SUMIF(列表, ">2")', { 列表: [1, 2, 3, 4] })).toBe(7);
	});

	it("formulajs 绑定：MEDIAN / LARGE 可用", () => {
		expect(evalValue("MEDIAN(列表)", { 列表: [1, 2, 5] })).toBe(2);
		expect(evalValue("LARGE(列表, 2)", { 列表: [1, 2, 5] })).toBe(2);
	});

	it("formulajs 绑定：PMT 走数值收口", () => {
		expect(evalValue("PMT(0.1/12, 12, 1000)")).toBeCloseTo(-87.9159, 3);
	});

	it("人员类函数在无上下文时返回 null", () => {
		expect(evalValue("CURRENT_USER()")).toBe(null);
	});
});
