/**
 * 实例数据复校验：必填、计算字段覆盖、字段级权限剔除与引用存在性
 *
 * 该模块不读 DB（引用校验以参数注入），因此测试无需 mock 数据库。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { describe, expect, it } from "vitest";
import {
	buildRefSnapshot,
	initialInstanceData,
	validateInstanceData,
} from "../form-data.server";

const schema: FormSchema = {
	version: 1,
	ownerFieldKey: "assignee",
	fields: [
		{ key: "title", type: "text", label: "标题", required: true },
		{ key: "amount", type: "money", label: "金额" },
		{
			key: "tax",
			type: "money",
			label: "税额",
			disabled: true,
			computed: "ROUND(amount * 0.06, 2)",
		},
		{
			key: "assignee",
			type: "reference",
			label: "负责人",
			reference: { source: "user" },
		},
		{
			key: "items",
			type: "subform",
			label: "明细",
			children: [
				{ key: "qty", type: "number", label: "数量" },
				{
					key: "handler",
					type: "reference",
					label: "处理人",
					reference: { source: "user" },
				},
			],
		},
	],
};

describe("validateInstanceData", () => {
	it("必填缺失时给出 required 问题", async () => {
		const result = await validateInstanceData(schema, {});
		expect(result.issues.some((issue) => issue.code === "required")).toBe(true);
	});

	it("计算字段以解算值覆盖提交值（防伪造）", async () => {
		const result = await validateInstanceData(schema, {
			title: "单据",
			amount: 100,
			tax: 99999,
		});
		expect(result.data.tax).toBe(6);
		expect(result.issues).toHaveLength(0);
	});

	it("非可写字段的提交值被剔除", async () => {
		const result = await validateInstanceData(
			schema,
			{ title: "单据", assignee: "u1" },
			{ fieldAccess: { assignee: "read" } },
		);
		expect(result.data).not.toHaveProperty("assignee");
	});

	it("引用 id 校验结果转为 invalid_reference 问题", async () => {
		const result = await validateInstanceData(
			schema,
			{ title: "单据", assignee: "ghost" },
			{
				validateReference: async (_source, ids) =>
					ids.map((refId) => ({ refId, message: "用户不存在" })),
			},
		);
		expect(
			result.issues.some(
				(issue) =>
					issue.code === "invalid_reference" && issue.fieldKey === "assignee",
			),
		).toBe(true);
	});

	it("子表单内的引用字段按行校验并带行下标定位", async () => {
		const result = await validateInstanceData(
			schema,
			{ title: "单据", items: [{ qty: 1, handler: "ghost" }] },
			{
				validateReference: async (_source, ids) =>
					ids.map((refId) => ({ refId, message: "用户不存在" })),
			},
		);
		expect(
			result.issues.some((issue) => issue.fieldKey === "items[0].handler"),
		).toBe(true);
	});
});

describe("buildRefSnapshot", () => {
	it("顶层引用字段冻结标签", async () => {
		const snapshot = await buildRefSnapshot(
			schema,
			{ assignee: "u1" },
			async (_source, ids) => ids.map((refId) => ({ refId, label: "张三" })),
		);
		expect(snapshot.assignee).toEqual([{ refId: "u1", label: "张三" }]);
	});

	it("子表单引用字段按 items[0].handler 路径冻结", async () => {
		const snapshot = await buildRefSnapshot(
			schema,
			{ items: [{ handler: "u2" }] },
			async (_source, ids) => ids.map((refId) => ({ refId, label: "李四" })),
		);
		expect(snapshot["items[0].handler"]).toEqual([
			{ refId: "u2", label: "李四" },
		]);
	});

	it("无引用值时快照为空对象", async () => {
		const snapshot = await buildRefSnapshot(schema, {}, async () => []);
		expect(snapshot).toEqual({});
	});
});

describe("initialInstanceData", () => {
	it("包含字段默认值与子表单空数组，不含派生字段", () => {
		const initial = initialInstanceData(schema);
		expect(initial.items).toEqual([]);
		expect(initial).not.toHaveProperty("tax");
	});
});
