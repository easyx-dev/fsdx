/**
 * 适配器测试：机器人报文与加签、HTTP 成功判定、短信参数映射、邮件配置守卫
 *
 * 只测纯逻辑与失败分支（真实外发依赖网络/服务商）：这些分支决定「失败归因」是否正确，
 * 而归因直接决定会不会无意义地重试。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendEmail } from "#/services/push/adapters/email";
import { sendHttp } from "#/services/push/adapters/http";
import {
	buildRobotPayload,
	buildSignedUrl,
	robotSign,
	sendRobot,
} from "#/services/push/adapters/robot";
import { sendSms } from "#/services/push/adapters/sms";
import {
	getSmsProvider,
	SMS_PROVIDERS,
	toNamedParams,
	toSmsParams,
} from "#/services/push/adapters/sms.providers";
import {
	classifyError,
	errorKindFromStatus,
	truncateResponseBody,
} from "#/services/push/adapters/types";

beforeEach(() => {
	vi.clearAllMocks();
});

describe("机器人报文与加签", () => {
	it("企微 text / markdown 两种报文", () => {
		expect(buildRobotPayload("wecom", false, "标题", "正文")).toEqual({
			msgtype: "text",
			text: { content: "标题\n正文" },
		});
		expect(buildRobotPayload("wecom", true, "标题", "正文")).toEqual({
			msgtype: "markdown",
			markdown: { content: "标题\n正文" },
		});
	});

	it("钉钉 markdown 报文带 title 字段", () => {
		expect(buildRobotPayload("dingtalk", true, "标题", "正文")).toEqual({
			msgtype: "markdown",
			markdown: { title: "标题", text: "标题\n正文" },
		});
	});

	it("飞书统一降级为 text 报文", () => {
		expect(buildRobotPayload("feishu", true, "标题", "正文")).toEqual({
			msg_type: "text",
			content: { text: "标题\n正文" },
		});
	});

	it("无标题时不产生前导换行", () => {
		expect(buildRobotPayload("wecom", false, undefined, "正文")).toEqual({
			msgtype: "text",
			text: { content: "正文" },
		});
	});

	it("加签时间戳单位按厂家取值（钉钉毫秒、其余秒）", () => {
		const url = "https://robot.example.com/hook";
		const now = 1700000000123;
		expect(buildSignedUrl(url, "dingtalk", "secret", now)).toContain(
			`timestamp=${now}`,
		);
		expect(buildSignedUrl(url, "feishu", "secret", now)).toContain(
			`timestamp=${Math.floor(now / 1000)}`,
		);
	});

	it("无密钥时不追加签名参数", () => {
		const url = "https://robot.example.com/hook";
		expect(buildSignedUrl(url, "wecom", undefined, Date.now())).toBe(url);
	});

	it("robotSign 产出 URL 安全字符串", () => {
		expect(robotSign("secret", 1700000000)).toMatch(/^[A-Za-z0-9%+/=]+$/);
	});

	it("未配置目标 URL 时返回 config 归因", async () => {
		const result = await sendRobot({
			channel: {
				code: "c1",
				name: "机器人",
				type: "wecom",
				target: null,
				secret: null,
				config: { type: "wecom" },
			},
			recipient: { kind: "endpoint" },
			content: "正文",
		});
		expect(result.ok).toBe(false);
		expect(result.errorKind).toBe("config");
	});

	it("业务错误码（errcode 非 0）按 config 归因，避免无意义重试", async () => {
		globalThis.fetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: () =>
				Promise.resolve(
					JSON.stringify({ errcode: 310000, errmsg: "签名错误" }),
				),
		}) as unknown as typeof fetch;

		const result = await sendRobot({
			channel: {
				code: "c1",
				name: "机器人",
				type: "dingtalk",
				target: "https://robot",
				secret: null,
				config: { type: "dingtalk" },
			},
			recipient: { kind: "endpoint" },
			content: "正文",
		});

		expect(result.ok).toBe(false);
		expect(result.errorKind).toBe("config");
		expect(result.error).toContain("310000");
	});
});

describe("HTTP 适配器", () => {
	it("未配置目标地址时返回 config 归因", async () => {
		const result = await sendHttp({
			channel: {
				code: "c1",
				name: "HTTP",
				type: "http",
				target: null,
				secret: null,
				config: { type: "http", method: "POST", auth: { type: "none" } },
			},
			recipient: { kind: "endpoint" },
			content: "正文",
		});
		expect(result.errorKind).toBe("config");
	});

	it("2xx 且 successPath 为真才算成功", async () => {
		globalThis.fetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: () => Promise.resolve(JSON.stringify({ data: { ok: true } })),
		}) as unknown as typeof fetch;

		const result = await sendHttp({
			channel: {
				code: "c1",
				name: "HTTP",
				type: "http",
				target: "https://api",
				secret: null,
				config: {
					type: "http",
					method: "POST",
					auth: { type: "none" },
					successPath: "data.ok",
				},
			},
			recipient: { kind: "endpoint" },
			content: "正文",
		});

		expect(result.ok).toBe(true);
	});

	it("2xx 但 successPath 为假时按失败处理", async () => {
		globalThis.fetch = vi.fn().mockResolvedValue({
			ok: true,
			status: 200,
			text: () => Promise.resolve(JSON.stringify({ data: { ok: false } })),
		}) as unknown as typeof fetch;

		const result = await sendHttp({
			channel: {
				code: "c1",
				name: "HTTP",
				type: "http",
				target: "https://api",
				secret: null,
				config: {
					type: "http",
					method: "POST",
					auth: { type: "none" },
					successPath: "data.ok",
				},
			},
			recipient: { kind: "endpoint" },
			content: "正文",
		});

		expect(result.ok).toBe(false);
		expect(result.errorKind).toBe("config");
	});

	it("5xx 归为可重试的 http_5xx", async () => {
		globalThis.fetch = vi.fn().mockResolvedValue({
			ok: false,
			status: 503,
			text: () => Promise.resolve("unavailable"),
		}) as unknown as typeof fetch;

		const result = await sendHttp({
			channel: {
				code: "c1",
				name: "HTTP",
				type: "http",
				target: "https://api",
				secret: null,
				config: { type: "http", method: "POST", auth: { type: "none" } },
			},
			recipient: { kind: "endpoint" },
			content: "正文",
		});

		expect(result.errorKind).toBe("http_5xx");
	});
});

describe("短信参数映射", () => {
	it("按模板声明的变量顺序取值，缺变量补空串", () => {
		expect(
			toSmsParams({ variableKeys: ["code", "name"] }, { code: "123" }),
		).toEqual(["123", ""]);
	});

	it("命名形态产出具名 JSON（阿里云要求）", () => {
		expect(toNamedParams({ variableKeys: ["code"] }, { code: "123" })).toEqual({
			code: "123",
		});
	});

	it("注册表只包含阿里云（模板不做手机号登录，不引入第二套 SDK）", () => {
		expect(SMS_PROVIDERS).toHaveLength(1);
		expect(getSmsProvider("aliyun")?.paramShape).toBe("named");
		expect(getSmsProvider("tencent")).toBeUndefined();
	});

	it("未配置 AccessKey 时返回 config 归因", async () => {
		const result = await sendSms({
			channel: {
				code: "c-sms",
				name: "短信",
				type: "sms",
				target: null,
				secret: null,
				config: { type: "sms", signName: "签名", templates: [] },
			},
			recipient: { kind: "sms", address: "13800138000" },
			content: "123456",
		});
		expect(result.errorKind).toBe("config");
	});

	it("渠道内没有对应模板时返回 config 归因", async () => {
		const result = await sendSms({
			channel: {
				code: "c-sms",
				name: "短信",
				type: "sms",
				target: null,
				secret: { accessKeyId: "k", accessKeySecret: "s" },
				config: { type: "sms", signName: "签名", templates: [] },
			},
			recipient: { kind: "sms", address: "13800138000" },
			content: "123456",
			templateCode: "missing",
		});
		expect(result.errorKind).toBe("config");
		expect(result.error).toContain("模板");
	});
});

describe("邮件适配器守卫", () => {
	it("未配置主机 / 发件人时返回 config 归因，不建立连接", async () => {
		const result = await sendEmail({
			channel: {
				code: "c-email",
				name: "邮件",
				type: "email",
				target: null,
				secret: null,
				config: {
					type: "email",
					host: "",
					port: 587,
					secure: false,
					user: "",
					from: "",
				},
			},
			recipient: { kind: "email", address: "u@test.com" },
			content: "正文",
		});
		expect(result.errorKind).toBe("config");
	});

	it("收到非邮件接收人时拒绝", async () => {
		const result = await sendEmail({
			channel: {
				code: "c-email",
				name: "邮件",
				type: "email",
				target: null,
				secret: null,
				config: {
					type: "email",
					host: "smtp.test",
					port: 587,
					secure: false,
					user: "",
					from: "a@test.com",
				},
			},
			recipient: { kind: "sms", address: "13800138000" },
			content: "正文",
		});
		expect(result.errorKind).toBe("config");
	});
});

describe("失败归因与响应截断", () => {
	it("按 HTTP 状态归类", () => {
		expect(errorKindFromStatus(401)).toBe("auth");
		expect(errorKindFromStatus(403)).toBe("auth");
		expect(errorKindFromStatus(404)).toBe("http_4xx");
		expect(errorKindFromStatus(500)).toBe("http_5xx");
		expect(errorKindFromStatus(302)).toBe("unknown");
	});

	it("超时与网络异常归为可重试类型", () => {
		expect(classifyError(new Error("request timeout")).errorKind).toBe(
			"timeout",
		);
		expect(
			classifyError(
				Object.assign(new Error("connect"), { code: "ECONNREFUSED" }),
			).errorKind,
		).toBe("network");
	});

	it("响应体超长时截断，避免写满投递记录", () => {
		const body = "x".repeat(3000);
		expect(truncateResponseBody(body)?.endsWith("…(truncated)")).toBe(true);
		expect(truncateResponseBody(undefined)).toBeUndefined();
	});
});
