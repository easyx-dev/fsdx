/**
 * 渠道表单映射测试
 *
 * 这类「表单字段 ↔ 服务层入参」的映射是管理端最常见的静默缺陷来源（字段改名、漏接、
 * 被别的字段顶替都不会报错），因此逐字段钉住：发件人与 SMTP 账号必须独立、
 * 未上表单的配置在更新时不被清空、非法请求头要报错而不是静默丢弃。
 */

import { describe, expect, it } from "vitest";
import {
	type ChannelFormValues,
	toChannelFormValues,
	toChannelPayload,
	toChannelUpdatePayload,
} from "#/client/routes/admin/_admin/push/-mods/push.form";

/** 邮件表单基线 */
function emailValues(
	overrides: Partial<ChannelFormValues> = {},
): ChannelFormValues {
	return {
		type: "email",
		name: "默认邮件通道",
		enabled: true,
		host: "smtp.example.com",
		port: 587,
		secure: false,
		user: "apikey-123",
		from: "noreply@example.com",
		replyTo: "support@example.com",
		password: "secret",
		...overrides,
	};
}

describe("toChannelPayload（邮件）", () => {
	it("发件人取「发件人」字段，不被 SMTP 账号顶替", () => {
		const payload = toChannelPayload(emailValues());

		expect(payload.config).toMatchObject({
			type: "email",
			user: "apikey-123",
			from: "noreply@example.com",
			replyTo: "support@example.com",
		});
	});

	it("凭据随表单写入（清空即清除）", () => {
		const payload = toChannelPayload(emailValues({ password: "" }));

		expect(payload.secret).toEqual({ password: "" });
	});
});

describe("toChannelFormValues（邮件）", () => {
	it("回填发件人、回复地址与凭据原文", () => {
		const values = toChannelFormValues({
			name: "默认邮件通道",
			type: "email",
			enabled: true,
			description: null,
			target: null,
			config: {
				type: "email",
				host: "smtp.example.com",
				port: 587,
				secure: false,
				user: "apikey-123",
				from: "noreply@example.com",
				replyTo: "support@example.com",
			},
			secret: { password: "secret" },
		});

		expect(values.from).toBe("noreply@example.com");
		expect(values.replyTo).toBe("support@example.com");
		expect(values.password).toBe("secret");
	});
});

describe("toChannelPayload（HTTP）", () => {
	it("自定义请求头按 JSON 解析为对象", () => {
		const payload = toChannelPayload({
			type: "http",
			name: "业务接口",
			target: "https://api.example.com/notify",
			method: "POST",
			authType: "bearer",
			token: "t-1",
			headersJson: '{"X-Tenant":"acme"}',
			timeoutMs: 5000,
		});

		expect(payload.config).toMatchObject({
			type: "http",
			headers: { "X-Tenant": "acme" },
			auth: { type: "bearer", token: "t-1" },
			timeoutMs: 5000,
		});
	});

	it("请求头非法 JSON 直接报错，不静默丢弃", () => {
		expect(() =>
			toChannelPayload({
				type: "http",
				name: "业务接口",
				target: "https://api.example.com/notify",
				headersJson: "not-json",
			}),
		).toThrow("自定义请求头必须是合法的 JSON 对象");
	});

	it("请求头留空时不产出 headers", () => {
		const payload = toChannelPayload({
			type: "http",
			name: "业务接口",
			target: "https://api.example.com/notify",
			headersJson: "   ",
		});

		expect((payload.config as { headers?: unknown }).headers).toBeUndefined();
	});
});

describe("toChannelUpdatePayload", () => {
	it("凭据始终随更新入参写入（回显后清空即清除）", () => {
		const payload = toChannelPayload(emailValues({ password: "" }));

		const update = toChannelUpdatePayload("c-1", payload);

		expect(update.id).toBe("c-1");
		expect(update.secret).toEqual({ password: "" });
	});
});
