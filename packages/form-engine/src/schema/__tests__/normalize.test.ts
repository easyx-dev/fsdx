/**
 * 数据规范化与必填校验测试
 */

import { describe, expect, it } from "vitest";
import type { FormField } from "../form.types";
import {
	collectDefaultValues,
	normalizeFormData,
	validateValues,
} from "../normalize";

describe("normalizeFormData", () => {
	const fields: FormField[] = [
		{ key: "amount", type: "money", label: "金额" },
		{ key: "tags", type: "multiSelect", label: "标签", options: [] },
		{ key: "period", type: "dateRange", label: "区间" },
		{ key: "enabled", type: "switch", label: "开关" },
		{
			key: "assignees",
			type: "reference",
			label: "负责人",
			reference: { source: "user", multiple: true },
		},
		{
			key: "owner",
			type: "reference",
			label: "单一负责人",
			reference: { source: "user" },
		},
		{
			key: "total",
			type: "rollup",
			label: "合计",
			rollup: { viaField: "owner", field: "x", agg: "sum" },
		},
		{ key: "group1", type: "group", label: "分组" },
	];

	it("数值字段收敛为 number，空值归 null", () => {
		const data = normalizeFormData(fields, { amount: "123.5" });
		expect(data.amount).toBe(123.5);
		expect(normalizeFormData(fields, { amount: "" }).amount).toBe(null);
	});

	it("不可转换的数值归 null 而不抛错", () => {
		expect(normalizeFormData(fields, { amount: "abc" }).amount).toBe(null);
	});

	it("多值字段去空去重并保持字符串", () => {
		const data = normalizeFormData(fields, { tags: ["a", "", "a", 3] });
		expect(data.tags).toEqual(["a", "3"]);
	});

	it("引用字段按 multiple 区分单值与数组", () => {
		const data = normalizeFormData(fields, {
			assignees: "u1",
			owner: ["u2", "u3"],
		});
		expect(data.assignees).toEqual(["u1"]);
		expect(data.owner).toBe("u2,u3");
	});

	it("日期区间保留至多两个元素", () => {
		const data = normalizeFormData(fields, {
			period: ["2026-01-01", "2026-01-31", "多余"],
		});
		expect(data.period).toEqual(["2026-01-01", "2026-01-31"]);
	});

	it("派生字段与结构字段不产生数据键", () => {
		const data = normalizeFormData(fields, { total: 100, group1: "x" });
		expect(data).not.toHaveProperty("total");
		expect(data).not.toHaveProperty("group1");
	});

	it("子表单按行规范化，子字段不写成顶层键", () => {
		const withSubform: FormField[] = [
			{
				key: "items",
				type: "subform",
				label: "明细",
				children: [
					{ key: "name", type: "text", label: "名称" },
					{ key: "qty", type: "number", label: "数量" },
				],
			},
		];
		const data = normalizeFormData(withSubform, {
			items: [
				{ name: " A ", qty: "2", 多余键: "x" },
				{ name: "", qty: "abc" },
			],
			name: "顶层残留",
		});
		expect(data.items).toEqual([
			{ name: " A ", qty: 2 },
			{ name: null, qty: null },
		]);
		// 子表单内字段不得出现在顶层
		expect(data).not.toHaveProperty("name");
	});

	it("分组子字段共享父级作用域", () => {
		const withGroup: FormField[] = [
			{
				key: "g",
				type: "group",
				label: "分组",
				children: [{ key: "inner", type: "text", label: "内层" }],
			},
		];
		const data = normalizeFormData(withGroup, { inner: "值" });
		expect(data.inner).toBe("值");
		expect(data).not.toHaveProperty("g");
	});

	it("未知键被剔除", () => {
		const data = normalizeFormData(fields, { 已删除字段: "残留" });
		expect(data).not.toHaveProperty("已删除字段");
	});
});

describe("collectDefaultValues", () => {
	it("取字段默认值，子表单默认空数组", () => {
		const defaults = collectDefaultValues([
			{
				key: "status",
				type: "select",
				label: "状态",
				options: [{ label: "草", value: "draft" }],
				defaultValue: "draft",
			},
			{ key: "items", type: "subform", label: "明细" },
			{
				key: "total",
				type: "rollup",
				label: "合计",
				rollup: { viaField: "items", field: "x", agg: "count" },
			},
		]);
		expect(defaults.status).toBe("draft");
		expect(defaults.items).toEqual([]);
		// 派生字段不参与默认值
		expect(defaults).not.toHaveProperty("total");
	});
});

describe("validateValues", () => {
	const fields: FormField[] = [
		{ key: "name", type: "text", label: "姓名", required: true },
		{
			key: "amount",
			type: "money",
			label: "金额",
			validators: { min: 10, max: 100 },
		},
		{
			key: "code",
			type: "text",
			label: "编码",
			validators: { minLength: 3, maxLength: 6 },
		},
		{
			key: "phone",
			type: "text",
			label: "电话",
			validators: { pattern: "^1\\d{10}$" },
		},
	];

	it("必填为空时报错", () => {
		const issues = validateValues(fields, {});
		expect(issues).toHaveLength(1);
		expect(issues[0]).toMatchObject({ fieldKey: "name", code: "required" });
	});

	it("隐藏或只读字段不参与必填校验", () => {
		const issues = validateValues(
			fields,
			{},
			{
				name: {
					visible: false,
					required: true,
					disabled: false,
					computed: false,
					value: null,
					cleared: false,
				},
			},
		);
		expect(issues).toHaveLength(0);
	});

	it("数值超范围报错", () => {
		const issues = validateValues(fields, { name: "张三", amount: 5 });
		expect(issues.map((issue) => issue.code)).toContain("out_of_range");
	});

	it("长度与正则校验生效", () => {
		const shortIssues = validateValues(fields, { name: "张三", code: "ab" });
		expect(shortIssues.map((issue) => issue.code)).toContain("too_long");

		const patternIssues = validateValues(fields, {
			name: "张三",
			phone: "123",
		});
		expect(patternIssues.map((issue) => issue.code)).toContain("not_a_string");
	});

	it("子表单自身的必填不参与顶层校验", () => {
		const withSubform: FormField[] = [
			{
				key: "items",
				type: "subform",
				label: "明细",
				required: true,
				children: [
					{ key: "name", type: "text", label: "名称", required: true },
				],
			},
		];
		const issues = validateValues(withSubform, { items: [] });
		expect(issues).toHaveLength(0);
	});

	it("自定义错误文案覆盖默认提示", () => {
		const issues = validateValues(
			[
				{
					key: "x",
					type: "text",
					label: "X",
					required: true,
					validators: { message: "请填写" },
				},
			],
			{},
		);
		expect(issues[0].message).toBe("请填写");
	});
});
