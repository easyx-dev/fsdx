/**
 * 查询 AST、变更 diff、打印渲染与数据权限的测试
 * 四个模块都是纯函数，集中在一个文件里便于对照「口径一致性」
 */

import { describe, expect, it } from "vitest";
import { buildDataScopeCondition, matchesDataScope } from "../data-scope";
import { diffFormData } from "../diff";
import type { FormField, FormSchema } from "../form.types";
import { renderPrintDocument, renderPrintTemplate } from "../print";
import {
	createEmptyQuery,
	getFilterableFields,
	isAggregateQuery,
	validateQueryFields,
} from "../query";

/** 一张含子表单的示例表单 */
const schema: FormSchema = {
	version: 1,
	ownerFieldKey: "assignee",
	fields: [
		{ key: "title", type: "text", label: "标题" },
		{ key: "amount", type: "money", label: "金额" },
		{
			key: "assignee",
			type: "reference",
			label: "负责人",
			reference: { source: "user" },
		},
		{
			key: "note",
			type: "rollup",
			label: "合计",
			rollup: { viaField: "assignee", field: "x", agg: "sum" },
		},
		{
			key: "items",
			type: "subform",
			label: "明细",
			children: [
				{ key: "name", type: "text", label: "名称" },
				{ key: "qty", type: "number", label: "数量" },
			],
		},
	],
};

describe("query", () => {
	it("可筛选字段排除派生字段与结构字段", () => {
		const keys = getFilterableFields(schema).map((field) => field.key);
		expect(keys).toContain("title");
		expect(keys).toContain("assignee");
		expect(keys).not.toContain("note");
		expect(keys).not.toContain("items");
	});

	it("含分组或指标即视为聚合查询", () => {
		expect(isAggregateQuery(createEmptyQuery())).toBe(false);
		expect(
			isAggregateQuery({ measures: [{ field: "amount", agg: "sum" }] }),
		).toBe(true);
		expect(isAggregateQuery({ groupBy: [{ field: "title" }] })).toBe(true);
	});

	it("执行前守卫能发现悬空字段、不支持筛选与聚合不匹配", () => {
		const errors = validateQueryFields(
			{
				filters: {
					op: "and",
					conditions: [
						{ field: "ghost", op: "eq", value: 1 },
						{ field: "note", op: "eq", value: 1 },
					],
				},
				groupBy: [{ field: "title", granularity: "month" }],
				measures: [{ field: "title", agg: "sum" }],
				sort: [{ field: "missing", direction: "asc" }],
			},
			schema,
		);
		expect(errors.some((message) => message.includes("ghost"))).toBe(true);
		expect(errors.some((message) => message.includes("不支持筛选"))).toBe(true);
		expect(errors.some((message) => message.includes("时间类型"))).toBe(true);
		expect(errors.some((message) => message.includes("不支持聚合"))).toBe(true);
		expect(errors.some((message) => message.includes("missing"))).toBe(true);
	});
});

describe("diffFormData", () => {
	const fields: readonly FormField[] = [
		{ key: "title", type: "text", label: "标题" },
		{ key: "amount", type: "money", label: "金额" },
		{
			key: "items",
			type: "subform",
			label: "明细",
			children: [{ key: "qty", type: "number", label: "数量" }],
		},
	];

	it("识别字段置值与清空", () => {
		const changes = diffFormData(
			{ title: "旧", amount: 100, items: [] },
			{ title: "新", amount: null, items: [] },
			fields,
		);
		expect(changes).toHaveLength(2);
		expect(changes.find((change) => change.fieldKey === "title")?.kind).toBe(
			"set",
		);
		expect(changes.find((change) => change.fieldKey === "amount")?.kind).toBe(
			"cleared",
		);
	});

	it("子表单按行定位变更路径", () => {
		const changes = diffFormData(
			{ items: [{ qty: 1 }] },
			{ items: [{ qty: 5 }] },
			fields,
		);
		expect(changes[0].path).toBe("items[0].qty");
		expect(changes[0].before).toBe(1);
		expect(changes[0].after).toBe(5);
	});

	it("行数变化单独报告", () => {
		const changes = diffFormData(
			{ items: [{ qty: 1 }] },
			{ items: [{ qty: 1 }, { qty: 2 }] },
			fields,
		);
		expect(
			changes.some(
				(change) => change.fieldKey === "items" && change.after === 2,
			),
		).toBe(true);
	});

	it("无变化时返回空清单", () => {
		expect(diffFormData({ title: "同" }, { title: "同" }, fields)).toHaveLength(
			0,
		);
	});
});

describe("print", () => {
	it("变量节点取字段值并转义 HTML", () => {
		const html = renderPrintTemplate(
			{
				type: "doc",
				content: [
					{
						type: "paragraph",
						content: [
							{ type: "text", text: "事由：" },
							{ type: "variable", attrs: { key: "reason" } },
						],
					},
				],
			},
			{ values: { reason: "<script>alert(1)</script>" } },
		);
		expect(html).toContain("&lt;script&gt;");
		expect(html).not.toContain("<script>");
	});

	it("引用字段按 refLabels 输出标签，数组以顿号连接", () => {
		const html = renderPrintTemplate(
			{
				type: "doc",
				content: [{ type: "variable", attrs: { key: "people" } }],
			},
			{
				values: { people: ["u1", "u2"] },
				refLabels: { u1: "张三", u2: "李四" },
				fieldTypes: { people: "reference" },
			},
		);
		expect(html).toBe("张三、李四");
	});

	it("表格行按子表单集合重复", () => {
		const doc = {
			type: "doc",
			content: [
				{
					type: "table",
					content: [
						{
							type: "tableRow",
							attrs: { repeatFor: "items" },
							content: [
								{
									type: "tableCell",
									content: [{ type: "variable", attrs: { key: "name" } }],
								},
							],
						},
					],
				},
			],
		};
		const html = renderPrintTemplate(doc, {
			values: { items: [{ name: "A" }, { name: "B" }] },
		});
		expect(html.match(/<tr>/g)?.length).toBe(2);
		expect(html).toContain("A");
		expect(html).toContain("B");
	});

	it("空集合渲染占位行，避免版式塌陷", () => {
		const html = renderPrintTemplate(
			{
				type: "doc",
				content: [
					{
						type: "tableRow",
						attrs: { repeatFor: "items" },
						content: [
							{ type: "tableHeader", content: [{ type: "text", text: "空" }] },
						],
					},
				],
			},
			{ values: { items: [] } },
		);
		expect(html).toContain("<tr>");
	});

	it("完整文档内置打印样式与纸张设置", () => {
		const html = renderPrintDocument(
			{
				type: "doc",
				content: [
					{ type: "paragraph", content: [{ type: "text", text: "x" }] },
				],
			},
			{ values: {}, title: "报销单", paperSize: "A5", margin: "10mm" },
		);
		expect(html).toContain("@page { size: A5 portrait; margin: 10mm; }");
		expect(html).toContain("<title>报销单</title>");
	});
});

describe("data-scope", () => {
	const actor = {
		userId: "u1",
		primaryDeptId: "d1",
		deptIds: ["d1", "d2"],
	};

	it("all 范围与 root 用户直接放行", () => {
		expect(buildDataScopeCondition(schema, { scope: "all" }, actor)).toEqual({
			kind: "all",
		});
		expect(
			buildDataScopeCondition(
				schema,
				{ scope: "self" },
				{ ...actor, isRoot: true },
			),
		).toEqual({ kind: "all" });
	});

	it("self 范围覆盖「我提交的」与「我是负责人」", () => {
		const condition = buildDataScopeCondition(schema, { scope: "self" }, actor);
		expect(condition.kind).toBe("anyOf");
		if (condition.kind !== "anyOf") return;
		expect(condition.clauses).toHaveLength(2);
		expect(matchesDataScope(condition, { submitterId: "u1", data: {} })).toBe(
			true,
		);
		expect(
			matchesDataScope(condition, {
				submitterId: "u2",
				data: { assignee: "u1" },
			}),
		).toBe(true);
		expect(
			matchesDataScope(condition, {
				submitterId: "u2",
				data: { assignee: "u9" },
			}),
		).toBe(false);
	});

	it("dept 范围按提交人主部门判定", () => {
		const condition = buildDataScopeCondition(schema, { scope: "dept" }, actor);
		expect(matchesDataScope(condition, { submitterDeptId: "d1" })).toBe(true);
		expect(matchesDataScope(condition, { submitterDeptId: "d9" })).toBe(false);
	});

	it("dept_and_children 使用宿主导入的子树集合", () => {
		const condition = buildDataScopeCondition(
			schema,
			{ scope: "dept_and_children" },
			actor,
			["d1", "d2", "d3"],
		);
		expect(matchesDataScope(condition, { submitterDeptId: "d3" })).toBe(true);
	});

	it("custom_depts 只允许指定部门", () => {
		const condition = buildDataScopeCondition(
			schema,
			{ scope: "custom_depts", deptIds: ["d7"] },
			actor,
		);
		expect(matchesDataScope(condition, { submitterDeptId: "d7" })).toBe(true);
		expect(matchesDataScope(condition, { submitterDeptId: "d1" })).toBe(false);
	});

	it("无可用部门时 fail-closed（拒绝而非放行）", () => {
		const condition = buildDataScopeCondition(
			schema,
			{ scope: "custom_depts", deptIds: [] },
			actor,
		);
		expect(matchesDataScope(condition, { submitterDeptId: "d1" })).toBe(false);
	});
});
