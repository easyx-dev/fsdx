/**
 * 字段树纯操作测试：路径定位、增删改移与跨父级移动
 */

import { describe, expect, it } from "vitest";
import {
	collectKeys,
	duplicateFieldAtPath,
	fieldsAtPath,
	flattenFields,
	insertFieldAtPath,
	isContainerPath,
	locateField,
	moveFieldTo,
	moveFieldWithinParent,
	removeFieldAtPath,
	replaceFieldAtPath,
	updateFieldAtPath,
} from "../field-tree";
import type { FormSchema } from "../form.types";

const schema: FormSchema = {
	version: 1,
	title: "报销单",
	fields: [
		{ key: "title", type: "text", label: "标题", span: 24 },
		{
			key: "items",
			type: "subform",
			label: "明细",
			children: [
				{ key: "name", type: "text", label: "名称", span: 12 },
				{ key: "amount", type: "money", label: "金额", span: 12 },
			],
		},
		{ key: "remark", type: "textarea", label: "备注", span: 24 },
	],
};

describe("locateField / fieldsAtPath", () => {
	it("按路径定位嵌套字段", () => {
		const located = locateField(schema, "items/amount");
		expect(located?.field.label).toBe("金额");
		expect(located?.scope.parentPath).toBe("items");
		expect(located?.index).toBe(1);
	});

	it("无效路径返回 null", () => {
		expect(locateField(schema, "items/ghost")).toBeNull();
	});

	it("取容器内字段列表", () => {
		expect(fieldsAtPath(schema, "items").map((field) => field.key)).toEqual([
			"name",
			"amount",
		]);
	});
});

describe("insertFieldAtPath", () => {
	it("在指定位置插入", () => {
		const next = insertFieldAtPath(schema, "items", 1, {
			key: "qty",
			type: "number",
			label: "数量",
		});
		expect(fieldsAtPath(next, "items").map((field) => field.key)).toEqual([
			"name",
			"qty",
			"amount",
		]);
	});

	it("越界索引收敛到末尾", () => {
		const next = insertFieldAtPath(schema, "", 99, {
			key: "tail",
			type: "text",
			label: "尾部",
		});
		expect(next.fields.at(-1)?.key).toBe("tail");
	});
});

describe("moveFieldTo", () => {
	it("跨父级移动", () => {
		const next = moveFieldTo(schema, "remark", "items", 0);
		expect(fieldsAtPath(next, "items")[0].key).toBe("remark");
		expect(next.fields.some((field) => field.key === "remark")).toBe(false);
	});

	it("同父级移动到目标下标", () => {
		const next = moveFieldTo(schema, "items/name", "items", 1);
		expect(fieldsAtPath(next, "items").map((field) => field.key)).toEqual([
			"amount",
			"name",
		]);
	});

	it("禁止移动到自身子树", () => {
		const next = moveFieldTo(
			{
				...schema,
				fields: [
					{
						key: "outer",
						type: "group",
						label: "外层",
						children: [{ key: "inner", type: "text", label: "内层" }],
					},
				],
			},
			"outer",
			"outer/inner",
		);
		expect(next.fields[0].key).toBe("outer");
	});
});

describe("其他树操作", () => {
	it("更新属性不改原对象", () => {
		const next = updateFieldAtPath(schema, "title", { required: true });
		expect(next.fields[0].required).toBe(true);
		expect(schema.fields[0].required).toBeUndefined();
	});

	it("整份替换字段", () => {
		const next = replaceFieldAtPath(schema, "title", {
			key: "title",
			type: "text",
			label: "标题二号",
		});
		expect(next.fields[0].label).toBe("标题二号");
	});

	it("删除字段", () => {
		const next = removeFieldAtPath(schema, "items/name");
		expect(fieldsAtPath(next, "items").map((field) => field.key)).toEqual([
			"amount",
		]);
	});

	it("同父级排序", () => {
		const next = moveFieldWithinParent(schema, "items", 0, 1);
		expect(fieldsAtPath(next, "items").map((field) => field.key)).toEqual([
			"amount",
			"name",
		]);
	});

	it("复制字段生成唯一 key", () => {
		const next = duplicateFieldAtPath(schema, "title", collectKeys(schema));
		expect(next.fields[1].key).toBe("title_copy");
	});

	it("容器判定", () => {
		expect(isContainerPath(schema, "")).toBe(true);
		expect(isContainerPath(schema, "items")).toBe(true);
		expect(isContainerPath(schema, "title")).toBe(false);
	});
});

describe("flattenFields", () => {
	it("按画布顺序扁平化并给出 key 链路径", () => {
		const entries = flattenFields(schema.fields);
		expect(entries.map((entry) => entry.path)).toEqual([
			"title",
			"items",
			"items/name",
			"items/amount",
			"remark",
		]);
	});

	it("子字段携带父级路径与类型", () => {
		const amount = flattenFields(schema.fields).find(
			(entry) => entry.key === "amount",
		);
		expect(amount).toMatchObject({
			label: "金额",
			type: "money",
			parentPath: "items",
		});
	});
});
