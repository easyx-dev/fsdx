/**
 * 敏感信息脱敏测试
 */

import { describe, expect, it } from "vitest";
import { maskAddress, maskEmail, maskPhone } from "#/utils/mask";

describe("maskEmail", () => {
	it("保留首字符与域名", () => {
		expect(maskEmail("alice@test.com")).toBe("a****@test.com");
	});

	it("单字符本地部分也至少遮蔽一位", () => {
		expect(maskEmail("a@test.com")).toBe("a*@test.com");
	});

	it("非法邮箱走通用兜底", () => {
		expect(maskEmail("not-an-email")).toBe("n**********l");
	});
});

describe("maskPhone", () => {
	it("保留前三后四", () => {
		expect(maskPhone("13800138000")).toBe("138****8000");
	});

	it("带国家码与分隔符时按其数字长度遮蔽", () => {
		expect(maskPhone("+86 138-0013-8000")).toBe("861******8000");
	});

	it("过短走通用兜底", () => {
		expect(maskPhone("123")).toBe("1*3");
	});
});

describe("maskAddress", () => {
	it("邮箱按类型脱敏", () => {
		expect(maskAddress("bob@test.com", "email")).toBe("b**@test.com");
	});

	it("手机号按类型脱敏", () => {
		expect(maskAddress("13800138000", "sms")).toBe("138****8000");
	});

	it("未指定类型时按内容判定", () => {
		expect(maskAddress("bob@test.com")).toBe("b**@test.com");
		expect(maskAddress("13800138000")).toBe("138****8000");
	});

	it("端点标识原样保留（不含敏感信息）", () => {
		expect(maskAddress("channel:default-wecom")).toBe("channel:default-wecom");
	});
});
