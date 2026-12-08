/**
 * 推送模板占位符解析测试
 */

import { describe, expect, it } from "vitest";
import {
	extractVariables,
	findUnusedVariables,
	renderTemplate,
} from "#/push/push-template";

describe("extractVariables", () => {
	it("提取占位符并去重、保持出现顺序", () => {
		expect(extractVariables("{{b}} 与 {{a}} 还有 {{b}}")).toEqual(["b", "a"]);
	});

	it("容忍占位符内的空格", () => {
		expect(extractVariables("{{ code }}")).toEqual(["code"]);
	});

	it("无占位符返回空数组", () => {
		expect(extractVariables("纯文本")).toEqual([]);
	});
});

describe("renderTemplate", () => {
	it("渲染标题与正文", () => {
		const result = renderTemplate(
			{ title: "{{site}} 验证码", content: "您的验证码是 {{code}}" },
			{ site: "FSDX", code: "123456" },
		);
		expect(result.title).toBe("FSDX 验证码");
		expect(result.content).toBe("您的验证码是 123456");
		expect(result.missing).toEqual([]);
	});

	it("缺变量替换为空串并回报缺失键（去重）", () => {
		const result = renderTemplate({ content: "{{a}}-{{b}}-{{a}}" }, { a: "1" });
		expect(result.content).toBe("1--1");
		expect(result.missing).toEqual(["b"]);
	});

	it("空串值按缺失处理（避免正文出现空段）", () => {
		const result = renderTemplate({ content: "[{{note}}]" }, { note: "" });
		expect(result.content).toBe("[]");
		expect(result.missing).toEqual(["note"]);
	});

	it("未传 title 时不产出 title", () => {
		const result = renderTemplate({ content: "正文" });
		expect(result.title).toBeUndefined();
	});
});

describe("findUnusedVariables", () => {
	it("返回声明但正文未使用的键", () => {
		const unused = findUnusedVariables(["code", "extra"], {
			title: "{{code}}",
			content: "您的验证码是 {{code}}",
		});
		expect(unused).toEqual(["extra"]);
	});
});
