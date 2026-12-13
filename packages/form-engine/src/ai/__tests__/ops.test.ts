/**
 * AI 补丁协议测试：操作校验、顺序应用、类型切换清理与摘要
 */

import { describe, expect, it } from "vitest";
import type { FormSchema } from "../../schema/form.types";
import {
	applyFormOperations,
	describeFormOperations,
	type FormOperation,
	formOperationsSchema,
	summarizeFormOperations,
} from "../ops";

const base: FormSchema = {
	version: 1,
	title: "报销单",
	fields: [
		{ key: "title", type: "text", label: "标题", span: 24 },
		{
			key: "kind",
			type: "select",
			label: "类型",
			options: [{ label: "出差", value: "trip" }],
		},
		{
			key: "items",
			type: "subform",
			label: "明细",
			children: [{ key: "amount", type: "money", label: "金额" }],
		},
	],
};

const parseOps = (input: unknown): FormOperation[] =>
	formOperationsSchema.parse(input);

describe("applyFormOperations", () => {
	it("新增字段（指定容器与位置）", () => {
		const ops = parseOps([
			{
				op: "add_field",
				parent: "items",
				index: 0,
				field: { key: "name", type: "text", label: "名称", span: 12 },
			},
		]);
		const result = applyFormOperations(base, ops);
		expect(result.errors).toEqual([]);
		const items = result.schema.fields.find((field) => field.key === "items");
		expect(items?.children?.map((field) => field.key)).toEqual([
			"name",
			"amount",
		]);
	});

	it("key 冲突时报错且不采用该操作", () => {
		const ops = parseOps([
			{
				op: "add_field",
				field: { key: "title", type: "text", label: "重复" },
			},
		]);
		const result = applyFormOperations(base, ops);
		expect(result.errors[0]).toContain("已存在");
		expect(result.schema.fields).toHaveLength(3);
	});

	it("更新字段属性", () => {
		const result = applyFormOperations(
			base,
			parseOps([
				{ op: "update_field", path: "title", patch: { required: true } },
			]),
		);
		expect(result.schema.fields[0].required).toBe(true);
	});

	it("改类型时清理旧类型配置", () => {
		const result = applyFormOperations(
			base,
			parseOps([
				{
					op: "update_field",
					path: "kind",
					patch: { type: "number", label: "数量" },
				},
			]),
		);
		const field = result.schema.fields.find((item) => item.key === "kind");
		expect(field?.type).toBe("number");
		expect(field?.options).toBeUndefined();
	});

	it("不允许改 key", () => {
		const result = applyFormOperations(
			base,
			parseOps([
				{ op: "update_field", path: "title", patch: { key: "renamed" } },
			]),
		);
		expect(result.errors[0]).toContain("不允许修改字段 key");
	});

	it("删除字段 / 删除不存在的字段", () => {
		const removed = applyFormOperations(
			base,
			parseOps([{ op: "remove_field", path: "title" }]),
		);
		expect(removed.errors).toEqual([]);
		expect(removed.schema.fields.map((field) => field.key)).toEqual([
			"kind",
			"items",
		]);

		const missing = applyFormOperations(
			base,
			parseOps([{ op: "remove_field", path: "ghost" }]),
		);
		expect(missing.errors[0]).toContain("不存在");
	});

	it("跨父级移动", () => {
		const result = applyFormOperations(
			base,
			parseOps([{ op: "move_field", path: "kind", parent: "items", index: 1 }]),
		);
		const items = result.schema.fields.find((field) => field.key === "items");
		expect(items?.children?.map((field) => field.key)).toEqual([
			"amount",
			"kind",
		]);
	});

	it("目标容器非法时报错", () => {
		const result = applyFormOperations(
			base,
			parseOps([{ op: "move_field", path: "kind", parent: "title" }]),
		);
		expect(result.errors[0]).toContain("目标容器");
	});

	it("修改表单级设置", () => {
		const result = applyFormOperations(
			base,
			parseOps([
				{ op: "set_form", patch: { title: "新标题", ownerFieldKey: "title" } },
			]),
		);
		expect(result.schema.title).toBe("新标题");
		expect(result.schema.ownerFieldKey).toBe("title");
	});

	it("维护联动规则", () => {
		const added = applyFormOperations(
			base,
			parseOps([
				{
					op: "add_rule",
					rule: {
						id: "rule_1",
						when: "title != ''",
						target: "kind",
						effect: { required: true },
					},
				},
			]),
		);
		expect(added.errors).toEqual([]);
		expect(added.schema.rules?.[0].id).toBe("rule_1");

		const updated = applyFormOperations(added.schema, [
			{
				op: "update_rule",
				id: "rule_1",
				patch: { effect: { disabled: true } },
			},
		]);
		expect(updated.schema.rules?.[0].effect.disabled).toBe(true);

		const removed = applyFormOperations(
			updated.schema,
			parseOps([{ op: "remove_rule", id: "rule_1" }]),
		);
		expect(removed.schema.rules).toEqual([]);
	});

	it("规则目标字段不存在时报错", () => {
		const result = applyFormOperations(
			base,
			parseOps([
				{
					op: "add_rule",
					rule: {
						id: "rule_2",
						when: "title != ''",
						target: "ghost",
						effect: {},
					},
				},
			]),
		);
		expect(result.errors[0]).toContain("目标字段");
	});

	it("逐条记录错误并继续应用后续操作", () => {
		const result = applyFormOperations(
			base,
			parseOps([
				{ op: "remove_field", path: "ghost" },
				{ op: "set_form", patch: { description: "继续执行" } },
			]),
		);
		expect(result.errors).toHaveLength(1);
		expect(result.schema.description).toBe("继续执行");
	});
});

describe("summarizeFormOperations", () => {
	it("输出中文改动摘要", () => {
		const summary = summarizeFormOperations(
			base,
			parseOps([
				{
					op: "add_field",
					parent: "items",
					field: { key: "qty", type: "number", label: "数量" },
				},
				{ op: "move_field", path: "kind", parent: "items", index: 0 },
				{ op: "update_field", path: "title", patch: { required: true } },
				{ op: "remove_field", path: "items/amount" },
			]),
		);
		expect(summary[0]).toContain("新增字段「数量」");
		expect(summary[0]).toContain("明细");
		expect(summary[1]).toContain("移动字段「类型」");
		expect(summary[2]).toContain("修改字段「标题」");
		expect(summary[3]).toContain("删除字段「金额」");
	});
});

describe("describeFormOperations", () => {
	it("列出全部操作与 path 约定", () => {
		const text = describeFormOperations();
		for (const op of [
			"add_field",
			"update_field",
			"remove_field",
			"move_field",
			"set_form",
			"add_rule",
			"update_rule",
			"remove_rule",
		]) {
			expect(text).toContain(op);
		}
		expect(text).toContain("items/qty");
	});
});
