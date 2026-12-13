/**
 * AI 层测试：JSON 提取容错与对话 prompt 组装
 */

import { describe, expect, it } from "vitest";
import type { FormSchema } from "../../schema/form.types";
import { extractJsonObject } from "../extract";
import {
	type AuthoringContext,
	buildChatRepairUserMessage,
	buildChatSystemPrompt,
} from "../prompts";

describe("extractJsonObject", () => {
	it("提取裸 JSON 对象", () => {
		const result = extractJsonObject('{"version":1,"fields":[]}');
		expect(result).toEqual({ ok: true, value: { version: 1, fields: [] } });
	});

	it("剥离 json 代码块围栏", () => {
		const result = extractJsonObject('```json\n{"a":1}\n```');
		expect(result).toEqual({ ok: true, value: { a: 1 } });
	});

	it("忽略前后解释性文字", () => {
		const result = extractJsonObject('好的，结果如下：\n{"a":1}\n希望有帮助。');
		expect(result).toEqual({ ok: true, value: { a: 1 } });
	});

	it("输出被截断时明确报错而非猜补", () => {
		const result = extractJsonObject('{"a":1,"b":{"c":2}');
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toContain("截断");
	});
});

const context: AuthoringContext = {
	contract: '{"type":"object","required":["version","fields"]}',
	referenceSources: [
		{ key: "user", label: "用户", multiple: false },
		{ key: "dept", label: "部门", multiple: false },
	],
	functionGroups: {
		logic: ["IF", "AND", "OR"],
		number: ["SUM", "ROUND"],
	},
	fieldTypeGroups: [
		{ label: "文本", types: ["text", "textarea"] },
		{ label: "引用与派生", types: ["reference", "lookup", "rollup"] },
	],
	templates: [{ name: "请假单", schema: { version: 1, fields: [] } }],
};

const schema: FormSchema = {
	version: 1,
	title: "差旅报销",
	fields: [{ key: "title", type: "text", label: "标题" }],
};

describe("buildChatSystemPrompt", () => {
	it("包含当前 DSL、契约、引用源、函数与字段类型", () => {
		const prompt = buildChatSystemPrompt(context, { schema, selection: [] });
		expect(prompt).toContain("差旅报销");
		expect(prompt).toContain(context.contract);
		expect(prompt).toContain("user（用户");
		expect(prompt).toContain("logic：IF、AND、OR");
		expect(prompt).toContain("文本：text、textarea");
		expect(prompt).toContain("请假单");
	});

	it("包含补丁协议与输出纪律", () => {
		const prompt = buildChatSystemPrompt(context, { schema, selection: [] });
		expect(prompt).toContain("add_field");
		expect(prompt).toContain("move_field");
		expect(prompt).toContain("```json");
		expect(prompt).toContain("不要输出整份 DSL");
		expect(prompt).toContain("不要编造");
	});

	it("渲染选中字段的路径与类型", () => {
		const prompt = buildChatSystemPrompt(context, {
			schema,
			selection: [
				{ path: "items/amount", key: "amount", label: "金额", type: "money" },
			],
		});
		expect(prompt).toContain("items/amount");
		expect(prompt).toContain("金额");
		expect(prompt).toContain("money");
	});

	it("无引用源时明确禁止 reference 类型", () => {
		const prompt = buildChatSystemPrompt(
			{ ...context, referenceSources: [] },
			{ schema, selection: [] },
		);
		expect(prompt).toContain("未注册任何引用源");
	});
});

describe("buildChatRepairUserMessage", () => {
	it("回灌问题清单与上一次输出", () => {
		const message = buildChatRepairUserMessage(
			"- fields[0].computed (dangling_ref): 引用了不存在的字段「ghost」",
			'{"operations":[]}',
		);
		expect(message).toContain("dangling_ref");
		expect(message).toContain('{"operations":[]}');
		expect(message).toContain("```json");
		expect(message).toContain("不要输出整份 DSL");
	});
});
