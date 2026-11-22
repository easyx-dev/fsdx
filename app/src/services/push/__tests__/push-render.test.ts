/**
 * 推送内容渲染与退避计算测试
 */

import { describe, expect, it } from "vitest";
import { PUSH_DELIVERY } from "#/services/push/push.constants";
import {
	backoffDelaySeconds,
	endpointRecipientLabel,
	extractVariables,
	findUnusedVariables,
	renderTemplate,
} from "#/services/push/push-render";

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

describe("backoffDelaySeconds", () => {
	it("首次失败后为基数 60 秒", () => {
		expect(backoffDelaySeconds(1)).toBe(PUSH_DELIVERY.RETRY_BASE_SECONDS);
	});

	it("逐次翻倍", () => {
		expect(backoffDelaySeconds(2)).toBe(120);
		expect(backoffDelaySeconds(3)).toBe(240);
		expect(backoffDelaySeconds(4)).toBe(480);
	});

	it("不超过上限", () => {
		expect(backoffDelaySeconds(10)).toBe(PUSH_DELIVERY.RETRY_MAX_SECONDS);
		expect(backoffDelaySeconds(0)).toBe(PUSH_DELIVERY.RETRY_BASE_SECONDS);
	});
});

describe("endpointRecipientLabel", () => {
	it("端点接收人不落 URL，只记渠道标识", () => {
		expect(endpointRecipientLabel("default-wecom")).toBe(
			"channel:default-wecom",
		);
	});
});
