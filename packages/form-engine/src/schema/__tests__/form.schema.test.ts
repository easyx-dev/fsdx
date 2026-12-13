/**
 * 表单 DSL 结构校验测试：类型专属必填项、表达式语法、重复 key 与根级引用
 */

import { describe, expect, it } from "vitest";
import { collectFieldKeys, parseFormSchema } from "../form.schema";
import type { FormSchema } from "../form.types";

/** 一个最小可用表单 */
function minimalSchema(): FormSchema {
	return {
		version: 1,
		title: "请假单",
		fields: [
			{ key: "start_date", type: "date", label: "开始日期", required: true },
			{ key: "days", type: "number", label: "天数" },
		],
	};
}

/** 断言校验失败且错误信息包含指定片段 */
function expectIssue(input: unknown, fragment: string) {
	const result = parseFormSchema(input);
	expect(result.ok).toBe(false);
	if (result.ok) return;
	const messages = result.issues.map((issue) => issue.message).join(" | ");
	expect(messages).toContain(fragment);
}

describe("parseFormSchema", () => {
	it("接受最小可用表单", () => {
		const result = parseFormSchema(minimalSchema());
		expect(result.ok).toBe(true);
	});

	it("字段 key 必须是合法标识符", () => {
		expectIssue(
			{
				version: 1,
				fields: [{ key: "1bad", type: "text", label: "x" }],
			},
			"字段 key",
		);
	});

	it("重复字段 key 被拒绝（含子表单内）", () => {
		const schema = minimalSchema();
		schema.fields.push({
			key: "details",
			type: "subform",
			label: "明细",
			children: [{ key: "days", type: "number", label: "重复" }],
		});
		expectIssue(schema, "重复");
	});

	it("选择类字段必须提供选项或字典编码", () => {
		expectIssue(
			{
				version: 1,
				fields: [{ key: "level", type: "select", label: "级别" }],
			},
			"必须提供选项或字典编码",
		);
	});

	it("引用字段必须配置引用源", () => {
		expectIssue(
			{
				version: 1,
				fields: [{ key: "assignee", type: "reference", label: "负责人" }],
			},
			"引用字段必须配置引用源",
		);
	});

	it("派生字段不允许必填", () => {
		expectIssue(
			{
				version: 1,
				fields: [
					{
						key: "total",
						type: "rollup",
						label: "合计",
						required: true,
						rollup: { viaField: "items", field: "amount", agg: "sum" },
					},
				],
			},
			"派生字段不支持必填",
		);
	});

	it("表达式语法错误透传解析器文案", () => {
		expectIssue(
			{
				version: 1,
				fields: [{ key: "a", type: "number", label: "A", computed: "1 +" }],
			},
			"Expected expression",
		);
	});

	it("只有子表单与分组可以嵌套字段", () => {
		expectIssue(
			{
				version: 1,
				fields: [
					{
						key: "bad",
						type: "text",
						label: "错误嵌套",
						children: [{ key: "inner", type: "text", label: "内层" }],
					},
				],
			},
			"只有子表单与分组可以包含嵌套字段",
		);
	});

	it("标题字段与负责人字段必须存在", () => {
		const schema = minimalSchema();
		schema.titleFieldKey = "not_exist";
		expectIssue(schema, "标题字段「not_exist」不存在");
	});

	it("联动规则目标字段必须存在", () => {
		const schema = minimalSchema();
		schema.rules = [
			{
				id: "r1",
				when: "days > 3",
				target: "ghost",
				effect: { required: true },
			},
		];
		expectIssue(schema, "目标字段不存在");
	});

	it("校验规则的下界不能大于上界", () => {
		expectIssue(
			{
				version: 1,
				fields: [
					{
						key: "amount",
						type: "money",
						label: "金额",
						validators: { min: 100, max: 10 },
					},
				],
			},
			"下界不能大于上界",
		);
	});
});

describe("collectFieldKeys", () => {
	it("递归收集子表单字段 key", () => {
		const keys = collectFieldKeys([
			{ key: "outer", type: "text", label: "外层" },
			{
				key: "items",
				type: "subform",
				label: "明细",
				children: [{ key: "inner", type: "text", label: "内层" }],
			},
		]);
		expect(keys).toEqual(["outer", "items", "inner"]);
	});

	it("接受平板/手机栅格覆盖", () => {
		const result = parseFormSchema({
			version: 1,
			fields: [
				{
					key: "amount",
					type: "number",
					label: "金额",
					span: 8,
					spanTablet: 12,
					spanMobile: 24,
				},
			],
		});
		expect(result.ok).toBe(true);
	});

	it("平板/手机栅格越界不通过", () => {
		expectIssue(
			{
				version: 1,
				fields: [
					{ key: "amount", type: "number", label: "金额", spanMobile: 25 },
				],
			},
			"Too big",
		);
	});
});
