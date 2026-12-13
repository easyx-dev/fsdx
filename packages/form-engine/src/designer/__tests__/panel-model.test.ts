/**
 * 右栏面板纯逻辑测试：类型门控、规则摘要与 id 生成、单号示例
 */

import dayjs from "dayjs";
import { describe, expect, it } from "vitest";
import type { FormRule } from "../../schema/form.types";
import {
	copyRuleId,
	nextRuleId,
	serialPreview,
	summarizeRuleEffect,
	supportsAnalytics,
	supportsDataSource,
	supportsDefaultValue,
	supportsInputState,
	supportsValidators,
	validatorGroups,
} from "../panel-model";

const rule = (id: string): FormRule => ({
	id,
	when: "",
	target: "a",
	effect: {},
});

describe("nextRuleId / copyRuleId", () => {
	it("空列表从 rule_1 开始", () => {
		expect(nextRuleId([])).toBe("rule_1");
	});

	it("取现有最大序号 +1，删除中间规则后不重号", () => {
		expect(nextRuleId([rule("rule_1"), rule("rule_3")])).toBe("rule_4");
	});

	it("非标准 id 不干扰序号，但仍避开已占用值", () => {
		expect(nextRuleId([rule("custom"), rule("rule_1"), rule("rule_2")])).toBe(
			"rule_3",
		);
	});

	it("复制规则 id 追加 _copy 并递增", () => {
		expect(copyRuleId(rule("rule_2"), [rule("rule_2")])).toBe("rule_2_copy");
		expect(
			copyRuleId(rule("rule_2"), [rule("rule_2"), rule("rule_2_copy")]),
		).toBe("rule_2_copy2");
	});
});

describe("summarizeRuleEffect", () => {
	it("按冲突消解优先级输出摘要", () => {
		expect(
			summarizeRuleEffect({ visible: false, disabled: true, required: true }),
		).toEqual(["隐藏", "只读", "必填"]);
	});

	it("赋值与选项过滤以非空表达式为准", () => {
		expect(summarizeRuleEffect({ value: "a + 1", optionsFrom: "b" })).toEqual([
			"赋值",
			"选项过滤",
		]);
		expect(summarizeRuleEffect({ value: "  " })).toEqual([]);
	});

	it("空效果没有摘要", () => {
		expect(summarizeRuleEffect({})).toEqual([]);
	});
});

describe("serialPreview", () => {
	it("与服务端同口径：前缀 + 日期段 + 补零流水", () => {
		expect(
			serialPreview(
				{ prefix: "EXP-", dateFormat: "YYYYMM", digits: 3 },
				dayjs("2026-12-12"),
			),
		).toBe("EXP-202612001");
	});

	it("缺省流水 4 位、无日期段时只留前缀与流水", () => {
		expect(serialPreview({ prefix: "A" }, dayjs("2026-12-12"))).toBe("A0001");
		expect(serialPreview(undefined)).toBe("");
	});
});

describe("类型门控", () => {
	it("校验规则只对值类型出现，文本/数值分组互斥", () => {
		expect(supportsValidators("text")).toBe(true);
		expect(supportsValidators("rollup")).toBe(false);
		expect(validatorGroups("text")).toEqual({ length: true, range: false });
		expect(validatorGroups("money")).toEqual({ length: false, range: true });
		expect(validatorGroups("select")).toEqual({ length: false, range: false });
	});

	it("数据源只对选择类字段出现", () => {
		expect(supportsDataSource("select")).toBe(true);
		expect(supportsDataSource("text")).toBe(false);
	});

	it("统计声明只对可筛选类型出现", () => {
		expect(supportsAnalytics("reference")).toBe(true);
		expect(supportsAnalytics("rollup")).toBe(false);
	});

	it("默认可配项排除文件、区间与富文本", () => {
		expect(supportsDefaultValue("text")).toBe(true);
		expect(supportsDefaultValue("upload")).toBe(false);
		expect(supportsDefaultValue("dateRange")).toBe(false);
	});

	it("分割线与分组没有必填/只读语义", () => {
		expect(supportsInputState("divider")).toBe(false);
		expect(supportsInputState("group")).toBe(false);
		expect(supportsInputState("subform")).toBe(true);
	});
});
