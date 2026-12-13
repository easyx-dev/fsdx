/**
 * 语义校验器测试：每条错误码至少覆盖一个场景
 */

import { describe, expect, it } from "vitest";
import type { FormSchema } from "../form.types";
import { formatIssuesForAi, hasBlockingIssue, lintFormSchema } from "../lint";

/** 取问题码集合 */
function codes(schema: FormSchema, options = {}) {
	return lintFormSchema(schema, options).map((issue) => issue.code);
}

/** 最小 schema 包装 */
function withFields(
	fields: FormSchema["fields"],
	extra: Partial<FormSchema> = {},
): FormSchema {
	return { version: 1, fields, ...extra };
}

describe("lintFormSchema", () => {
	it("表达式引用不存在的字段时报悬空引用", () => {
		const schema = withFields([
			{ key: "a", type: "number", label: "A", computed: "ghost * 2" },
		]);
		expect(codes(schema)).toContain("dangling_ref");
	});

	it("计算字段互相依赖成环时报循环依赖", () => {
		const schema = withFields([
			{
				key: "a",
				type: "number",
				label: "A",
				disabled: true,
				computed: "b + 1",
			},
			{
				key: "b",
				type: "number",
				label: "B",
				disabled: true,
				computed: "a + 1",
			},
		]);
		expect(codes(schema)).toContain("cyclic_dependency");
	});

	it("引用源未注册时报错", () => {
		const schema = withFields([
			{
				key: "u",
				type: "reference",
				label: "人",
				reference: { source: "unknown_src" },
			},
		]);
		expect(
			codes(schema, { knownReferenceSources: ["user", "dept"] }),
		).toContain("unknown_reference_source");
	});

	it("引用其它表单缺 formCode 或目标不存在时报错", () => {
		const missing = withFields([
			{
				key: "f",
				type: "reference",
				label: "引用",
				reference: { source: "form" },
			},
		]);
		expect(codes(missing)).toContain("missing_form_code");

		const unknown = withFields([
			{
				key: "f",
				type: "reference",
				label: "引用",
				reference: { source: "form", formCode: "nope" },
			},
		]);
		expect(codes(unknown, { resolveFormSchema: () => undefined })).toContain(
			"unknown_form_code",
		);
	});

	it("派生字段的关联跳板必须存在且为引用字段", () => {
		const notExist = withFields([
			{
				key: "t",
				type: "rollup",
				label: "合计",
				rollup: { viaField: "ghost", field: "x", agg: "sum" },
			},
		]);
		expect(codes(notExist)).toContain("dangling_ref");

		const notReference = withFields([
			{ key: "plain", type: "text", label: "普通" },
			{
				key: "t",
				type: "rollup",
				label: "合计",
				rollup: { viaField: "plain", field: "x", agg: "sum" },
			},
		]);
		expect(codes(notReference)).toContain("aggregation_mismatch");
	});

	it("聚合方式与字段类型不匹配时报错", () => {
		const schema = withFields([
			{
				key: "tags",
				type: "multiSelect",
				label: "标签",
				options: [],
				analytics: { measure: "sum" },
			},
		]);
		expect(codes(schema)).toContain("aggregation_mismatch");
	});

	it("空分组给出警告而非阻断", () => {
		const schema = withFields([{ key: "g", type: "group", label: "空分组" }]);
		const issues = lintFormSchema(schema);
		expect(issues.map((issue) => issue.code)).toContain("empty_container");
		expect(hasBlockingIssue(issues)).toBe(false);
	});

	it("配置了公式但未只读时给出警告", () => {
		const schema = withFields([
			{ key: "a", type: "number", label: "A" },
			{ key: "b", type: "number", label: "B", computed: "a * 2" },
		]);
		const issues = lintFormSchema(schema);
		expect(issues.map((issue) => issue.code)).toContain("computed_editable");
		expect(hasBlockingIssue(issues)).toBe(false);
	});

	it("同一字段多条规则给出冲突提示", () => {
		const schema = withFields(
			[
				{ key: "a", type: "number", label: "A" },
				{ key: "b", type: "text", label: "B" },
			],
			{
				rules: [
					{ id: "r1", when: "a > 1", target: "b", effect: { required: true } },
					{ id: "r2", when: "a > 2", target: "b", effect: { disabled: true } },
				],
			},
		);
		expect(codes(schema)).toContain("rule_conflict");
	});

	it("子表单内部表达式以行作用域校验，不误报外部字段", () => {
		const schema = withFields([
			{ key: "outer", type: "number", label: "外部" },
			{
				key: "items",
				type: "subform",
				label: "明细",
				children: [
					{ key: "qty", type: "number", label: "数量" },
					{
						key: "sub_total",
						type: "number",
						label: "小计",
						disabled: true,
						computed: "qty * 2",
					},
				],
			},
		]);
		expect(codes(schema)).not.toContain("dangling_ref");
	});

	it("跨表单引用成环时报错", () => {
		const a: FormSchema = withFields([
			{
				key: "x",
				type: "reference",
				label: "引用B",
				reference: { source: "form", formCode: "B" },
			},
		]);
		const b: FormSchema = withFields([
			{
				key: "y",
				type: "reference",
				label: "引用A",
				reference: { source: "form", formCode: "A" },
			},
		]);
		const issues = lintFormSchema(a, {
			formCode: "A",
			resolveFormSchema: (code) =>
				code === "B" ? b : code === "A" ? a : undefined,
		});
		expect(issues.map((issue) => issue.code)).toContain("cross_form_cycle");
	});

	it("问题清单按 error 优先排序，且可格式化为 AI 回灌文本", () => {
		const schema = withFields([
			{ key: "g", type: "group", label: "空分组" },
			{ key: "a", type: "number", label: "A", computed: "ghost" },
		]);
		const issues = lintFormSchema(schema);
		expect(issues[0].severity).toBe("error");
		expect(formatIssuesForAi(issues)).toContain("dangling_ref");
	});
});
