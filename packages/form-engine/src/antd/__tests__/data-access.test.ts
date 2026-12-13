/**
 * 字段级权限在「数据视图层」的一致性：列工厂与筛选栏都必须剔除 hidden 字段
 *
 * 这两处是最容易漏权限的地方（能看见列、能用筛选反推被隐藏的值），
 * 因此以纯函数单测锁死口径。
 */

import { describe, expect, it } from "vitest";
import type { FieldAccess, FormSchema } from "../../schema";
import { buildFormDataColumns } from "../dataColumns";
import { buildFilterFields } from "../QueryFilterBar";

const schema: FormSchema = {
	version: 1,
	titleFieldKey: "title",
	fields: [
		{ key: "title", type: "text", label: "标题" },
		{ key: "amount", type: "money", label: "金额" },
		{ key: "secret", type: "text", label: "机密备注" },
		{
			key: "total",
			type: "rollup",
			label: "合计",
			rollup: { viaField: "title", field: "x", agg: "sum" },
		},
	],
};

const access: Record<string, FieldAccess> = {
	secret: "hidden",
	amount: "read",
};

describe("buildFormDataColumns", () => {
	it("hidden 字段不生成列，read 字段仍展示", () => {
		const columns = buildFormDataColumns(schema, { fieldAccess: access });
		const keys = columns.map((column) => String(column.key));
		expect(keys).toContain("title");
		expect(keys).toContain("amount");
		expect(keys).not.toContain("secret");
	});

	it("无权限配置时全部展示（含只读字段）", () => {
		const columns = buildFormDataColumns(schema);
		expect(columns.map((column) => String(column.key))).toContain("secret");
	});
});

describe("buildFilterFields", () => {
	it("hidden 字段不提供筛选，read 字段仍可筛选", () => {
		const fields = buildFilterFields(schema, { fieldAccess: access });
		const keys = fields.map((field) => field.key);
		expect(keys).toContain("title");
		expect(keys).toContain("amount");
		expect(keys).not.toContain("secret");
	});

	it("派生字段（lookup/rollup）不可筛选", () => {
		const fields = buildFilterFields(schema);
		expect(fields.map((field) => field.key)).not.toContain("total");
	});

	it("onlyKeys 与权限过滤同时生效", () => {
		const fields = buildFilterFields(schema, {
			onlyKeys: ["title", "secret"],
			fieldAccess: access,
		});
		expect(fields.map((field) => field.key)).toEqual(["title"]);
	});
});
