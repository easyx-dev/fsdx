/**
 * 对话补丁提取测试：围栏解析、取最后一个补丁、正文剥离与截断判定
 */

import { describe, expect, it } from "vitest";
import { extractFormPatch, stripFormPatch } from "../chat-prompt";

const patch = (fieldKey: string): string =>
	`{"operations":[{"op":"add_field","field":{"key":"${fieldKey}","type":"text","label":"${fieldKey}"}}]}`;

describe("extractFormPatch", () => {
	it("从正文中提取补丁并剥离围栏", () => {
		const text = `已新增金额字段。\n\n\`\`\`json\n${patch("amount")}\n\`\`\``;
		const result = extractFormPatch(text);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.operations).toHaveLength(1);
		expect(result.operations[0].op).toBe("add_field");
		expect(result.text).toBe("已新增金额字段。");
	});

	it("存在多个补丁时取最后一个（重试场景）", () => {
		const text = [
			"第一次尝试。",
			"```json",
			patch("first"),
			"```",
			"修正后：",
			"```json",
			patch("final"),
			"```",
		].join("\n");
		const result = extractFormPatch(text);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect((result.operations[0] as { field: { key: string } }).field.key).toBe(
			"final",
		);
		expect(result.text).toContain("修正后：");
		expect(result.text).not.toContain("first");
	});

	it("无补丁时按纯问答处理", () => {
		const result = extractFormPatch("为什么金额字段需要必填？");
		expect(result).toEqual({
			ok: true,
			operations: [],
			text: "为什么金额字段需要必填？",
		});
	});

	it("前面有结构错误的补丁块时仍取最后一个合法补丁", () => {
		const text = [
			"第一次尝试。",
			"```json",
			'{"operations":[{"op":"unknown"}]}',
			"```",
			"（校验未通过，正在自动修正）",
			"已修正：",
			"```json",
			patch("final"),
			"```",
		].join("\n");
		const result = extractFormPatch(text);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect((result.operations[0] as { field: { key: string } }).field.key).toBe(
			"final",
		);
		expect(result.text).toContain("已修正：");
		expect(result.text).not.toContain('"unknown"');
	});

	it("补丁结构非法时明确报错", () => {
		const result = extractFormPatch(
			'补充：\n```json\n{"operations":[{"op":"unknown"}]}\n```',
		);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("补丁结构不合法");
	});

	it("围栏未闭合视为截断", () => {
		const result = extractFormPatch('好的：\n```json\n{"operations":[');
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("未闭合");
	});

	it("非 json 围栏不当作补丁", () => {
		const result = extractFormPatch(
			'示例：\n```ts\nconst a = 1;\n```\n```json\n{"operations":[]}\n```',
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.operations).toEqual([]);
		expect(result.text).toContain("```ts");
	});
});

describe("stripFormPatch", () => {
	it("保留非补丁代码块", () => {
		const text = `说明\n\`\`\`ts\nconst a = 1;\n\`\`\`\n\`\`\`json\n${patch("x")}\n\`\`\``;
		expect(stripFormPatch(text)).toBe("说明\n```ts\nconst a = 1;\n```");
	});

	it("未闭合补丁块从开头截断", () => {
		expect(stripFormPatch('说明\n```json\n{"operations":[')).toBe("说明");
	});

	it("结构不合法但含 operations 的围栏同样剥离", () => {
		expect(
			stripFormPatch(
				'说明\n```json\n{"operations":[{"op":"unknown"}]}\n```\n结束',
			),
		).toBe("说明\n\n结束");
	});
});
