/**
 * 导入解析：CSV 表头/行提取、空文件与缺失内容、列映射建议
 *
 * XLSX 分支不在此测试（需要真实二进制），由 e2e 的上传流程覆盖。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { describe, expect, it } from "vitest";
import {
	MAX_IMPORT_ROWS,
	parseImportSheet,
	suggestColumnMapping,
} from "../form-import.server";

const schema: FormSchema = {
	version: 1,
	fields: [
		{ key: "title", type: "text", label: "标题" },
		{ key: "amount", type: "money", label: "金额" },
		{
			key: "assignee",
			type: "reference",
			label: "负责人",
			reference: { source: "user" },
		},
	],
};

describe("parseImportSheet（CSV）", () => {
	it("提取表头与数据行，忽略空行", async () => {
		const sheet = await parseImportSheet({
			format: "csv",
			text: "标题,金额\n差旅报销,1200\n\n,,\n会议报销,300\n",
		});
		expect(sheet.headers).toEqual(["标题", "金额"]);
		expect(sheet.rows).toHaveLength(2);
		expect(sheet.rows[0][0]).toBe("差旅报销");
	});

	it("兼容 CRLF 与带引号的逗号字段", async () => {
		const sheet = await parseImportSheet({
			format: "csv",
			text: '标题,金额\r\n"差旅,含逗号",900\r\n',
		});
		expect(sheet.rows[0][0]).toBe("差旅,含逗号");
	});

	it("只有表头时数据行为空", async () => {
		const sheet = await parseImportSheet({
			format: "csv",
			text: "标题,金额\n",
		});
		expect(sheet.headers).toEqual(["标题", "金额"]);
		expect(sheet.rows).toHaveLength(0);
	});

	it("空内容报错", async () => {
		await expect(parseImportSheet({ format: "csv", text: "" })).rejects.toThrow(
			/文件为空/,
		);
	});

	it("缺少文件内容时报错", async () => {
		await expect(parseImportSheet({ format: "xlsx" })).rejects.toThrow(
			/缺少 XLSX 文件内容/,
		);
		await expect(parseImportSheet({ format: "csv" })).rejects.toThrow(
			/缺少 CSV 内容/,
		);
	});
});

describe("导入行数上限", () => {
	it("超过 MAX_IMPORT_ROWS 行直接拒绝", async () => {
		const body = Array.from(
			{ length: MAX_IMPORT_ROWS + 1 },
			(_, index) => `行${index},1`,
		).join("\n");
		await expect(
			parseImportSheet({ format: "csv", text: `标题,金额\n${body}\n` }),
		).rejects.toThrow(/最多导入/);
	});

	it("恰好 MAX_IMPORT_ROWS 行通过", async () => {
		const body = Array.from(
			{ length: MAX_IMPORT_ROWS },
			(_, index) => `行${index},1`,
		).join("\n");
		const sheet = await parseImportSheet({
			format: "csv",
			text: `标题,金额\n${body}\n`,
		});
		expect(sheet.rows).toHaveLength(MAX_IMPORT_ROWS);
	});
});

describe("suggestColumnMapping", () => {
	it("按字段文案与 key 匹配表头", () => {
		const mapping = suggestColumnMapping(schema, ["标题", "amount", "未知列"]);
		expect(mapping).toEqual({ 标题: "title", amount: "amount" });
	});

	it("表头包含字段文案时也能命中", () => {
		const mapping = suggestColumnMapping(schema, ["报销金额（元）"]);
		expect(mapping["报销金额（元）"]).toBe("amount");
	});
});
