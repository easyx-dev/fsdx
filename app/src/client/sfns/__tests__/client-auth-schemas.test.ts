/**
 * 客户端认证 Schema 验证测试（登录 / 注册 / 找回密码）
 */
import { describe, expect, it } from "vitest";
import { sendCaptchaWithImageSchema } from "#/client/sfns/captcha.functions";
import {
	clientLoginSchema,
	forgotPasswordSchema,
	registerSchema,
} from "#/client/sfns/client-auth.functions";

describe("clientLoginSchema（客户端登录）", () => {
	it("合法输入校验通过", () => {
		expect(
			clientLoginSchema.safeParse({ username: "admin", password: "pw" })
				.success,
		).toBe(true);
	});

	it("空用户名失败", () => {
		expect(
			clientLoginSchema.safeParse({ username: "", password: "pw" }).success,
		).toBe(false);
	});

	it("空密码失败", () => {
		expect(
			clientLoginSchema.safeParse({ username: "admin", password: "" }).success,
		).toBe(false);
	});

	it("超长用户名（51 字符）失败", () => {
		expect(
			clientLoginSchema.safeParse({ username: "a".repeat(51), password: "pw" })
				.success,
		).toBe(false);
	});
});

describe("registerSchema（客户端注册）", () => {
	it("合法注册输入校验通过", () => {
		expect(
			registerSchema.safeParse({
				username: "user",
				email: "u@t.com",
				password: "123456",
				captcha: "123456",
			}).success,
		).toBe(true);
	});

	it("邮箱格式错误失败", () => {
		expect(
			registerSchema.safeParse({
				username: "user",
				email: "bad",
				password: "123456",
				captcha: "123456",
			}).success,
		).toBe(false);
	});

	it("密码不足 6 位失败", () => {
		expect(
			registerSchema.safeParse({
				username: "user",
				email: "u@t.com",
				password: "12345",
				captcha: "123456",
			}).success,
		).toBe(false);
	});

	it("验证码不是 6 位失败", () => {
		expect(
			registerSchema.safeParse({
				username: "user",
				email: "u@t.com",
				password: "123456",
				captcha: "12345",
			}).success,
		).toBe(false);
	});
});

describe("sendCaptchaWithImageSchema（发送验证码）", () => {
	it("合法输入通过", () => {
		expect(
			sendCaptchaWithImageSchema.safeParse({
				email: "u@t.com",
				imageToken: "token-123",
				imageCode: "ABCD",
			}).success,
		).toBe(true);
	});

	it("非法邮箱失败", () => {
		expect(
			sendCaptchaWithImageSchema.safeParse({
				email: "not-email",
				imageToken: "token-123",
				imageCode: "ABCD",
			}).success,
		).toBe(false);
	});

	it("缺少 imageToken 失败", () => {
		expect(
			sendCaptchaWithImageSchema.safeParse({
				email: "u@t.com",
				imageCode: "ABCD",
			}).success,
		).toBe(false);
	});

	it("缺少 imageCode 失败", () => {
		expect(
			sendCaptchaWithImageSchema.safeParse({
				email: "u@t.com",
				imageToken: "token-123",
			}).success,
		).toBe(false);
	});
});

describe("forgotPasswordSchema（客户端忘记密码）", () => {
	it("合法输入校验通过", () => {
		expect(
			forgotPasswordSchema.safeParse({
				email: "u@t.com",
				captcha: "123456",
				password: "123456",
				confirmPassword: "123456",
			}).success,
		).toBe(true);
	});

	it("两次密码不一致（refine）失败", () => {
		const result = forgotPasswordSchema.safeParse({
			email: "u@t.com",
			captcha: "123456",
			password: "123456",
			confirmPassword: "654321",
		});
		expect(result.success).toBe(false);
	});

	it("邮箱格式错误失败", () => {
		expect(
			forgotPasswordSchema.safeParse({
				email: "bad",
				captcha: "123456",
				password: "123456",
				confirmPassword: "123456",
			}).success,
		).toBe(false);
	});

	it("密码不足 6 位失败", () => {
		expect(
			forgotPasswordSchema.safeParse({
				email: "u@t.com",
				captcha: "123456",
				password: "12345",
				confirmPassword: "12345",
			}).success,
		).toBe(false);
	});
});
