/**
 * 推送模块入参校验测试：渠道 / 策略 / 模板的创建与更新 schema
 */
import { describe, expect, it } from "vitest";
import {
	pushChannelCreateSchema,
	pushChannelSecretSchema,
	pushChannelTypeSchema,
	pushChannelUpdateSchema,
	pushIdSchema,
	pushListSchema,
	pushPolicyCreateSchema,
	pushPolicyUpdateSchema,
	pushResendSchema,
	pushTemplateCreateSchema,
	pushTemplateUpdateSchema,
	pushTestSendSchema,
} from "#/services/push/push.schemas";

/** 一份合法的邮件渠道创建入参 */
const emailChannelInput = {
	code: "default-email",
	name: "默认邮箱",
	type: "email",
	config: {
		type: "email",
		host: "smtp.test",
		port: 587,
		secure: false,
		user: "noreply@test.com",
		from: "noreply@test.com",
	},
};

describe("pushChannelTypeSchema", () => {
	it("接受全部渠道类型", () => {
		for (const type of [
			"email",
			"sms",
			"dingtalk",
			"wecom",
			"feishu",
			"http",
		]) {
			expect(pushChannelTypeSchema.safeParse(type).success).toBe(true);
		}
	});

	it("非法渠道类型被拒绝", () => {
		expect(pushChannelTypeSchema.safeParse("telegram").success).toBe(false);
	});
});

describe("pushChannelCreateSchema", () => {
	it("合法邮件渠道通过校验并补默认值", () => {
		const parsed = pushChannelCreateSchema.parse(emailChannelInput);

		expect(parsed.enabled).toBe(true);
		expect(parsed.code).toBe("default-email");
	});

	it("缺 name 被拒绝", () => {
		const { name: _name, ...rest } = emailChannelInput;
		expect(pushChannelCreateSchema.safeParse(rest).success).toBe(false);
	});

	it("code 含大写字母或非法字符被拒绝", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				code: "Default_Email",
			}).success,
		).toBe(false);
	});

	it("code 以中划线开头被拒绝", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				code: "-email",
			}).success,
		).toBe(false);
	});

	it("config 的判别字段取值非法被拒绝", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				config: { type: "telegram" },
			}).success,
		).toBe(false);
	});

	it("缺 config 被拒绝", () => {
		const { config: _config, ...rest } = emailChannelInput;
		expect(pushChannelCreateSchema.safeParse(rest).success).toBe(false);
	});

	it("邮件端口越界被拒绝（1–65535）", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				config: { ...emailChannelInput.config, port: 70_000 },
			}).success,
		).toBe(false);
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				config: { ...emailChannelInput.config, port: 0 },
			}).success,
		).toBe(false);
	});

	it("邮件主机 / 发件人为空被拒绝", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				config: { ...emailChannelInput.config, host: "" },
			}).success,
		).toBe(false);
		expect(
			pushChannelCreateSchema.safeParse({
				...emailChannelInput,
				config: { ...emailChannelInput.config, from: "" },
			}).success,
		).toBe(false);
	});

	it("短信模板缺 templateId 被拒绝", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				code: "sms-1",
				name: "短信",
				type: "sms",
				config: {
					type: "sms",
					signName: "签名",
					templates: [
						{ code: "verify", templateId: "", variableKeys: ["code"] },
					],
				},
			}).success,
		).toBe(false);
	});

	it("HTTP 渠道请求方法只接受 GET / POST / PUT", () => {
		const http = {
			code: "custom-http",
			name: "自定义 HTTP",
			type: "http",
			config: {
				type: "http",
				method: "DELETE",
				auth: { type: "none" },
			},
		};
		expect(pushChannelCreateSchema.safeParse(http).success).toBe(false);
		expect(
			pushChannelCreateSchema.safeParse({
				...http,
				config: { ...http.config, method: "POST" },
			}).success,
		).toBe(true);
	});

	it("HTTP 渠道超时越界被拒绝（1000–120000）", () => {
		expect(
			pushChannelCreateSchema.safeParse({
				code: "custom-http",
				name: "自定义 HTTP",
				type: "http",
				config: {
					type: "http",
					method: "POST",
					auth: { type: "bearer" },
					timeoutMs: 500,
				},
			}).success,
		).toBe(false);
	});

	it("凭据字段全部可选（端点类渠道无需凭据）", () => {
		expect(pushChannelSecretSchema.safeParse({}).success).toBe(true);
		expect(
			pushChannelSecretSchema.safeParse({ token: "t", password: "p" }).success,
		).toBe(true);
	});
});

describe("pushChannelUpdateSchema", () => {
	it("只传 id 即通过（部分更新）", () => {
		expect(pushChannelUpdateSchema.safeParse({ id: "c-1" }).success).toBe(true);
	});

	it("缺 id 被拒绝", () => {
		expect(pushChannelUpdateSchema.safeParse({ name: "改名" }).success).toBe(
			false,
		);
	});

	it("code 不在更新入参里（稳定标识不可改）", () => {
		const parsed = pushChannelUpdateSchema.parse({
			id: "c-1",
			code: "renamed",
		});

		expect(parsed).not.toHaveProperty("code");
	});

	it("部分更新时字段校验仍生效", () => {
		expect(
			pushChannelUpdateSchema.safeParse({ id: "c-1", name: "" }).success,
		).toBe(false);
	});
});

describe("pushPolicyCreateSchema", () => {
	it("合法策略通过校验并补默认值", () => {
		const parsed = pushPolicyCreateSchema.parse({
			code: "email-verify-code",
			name: "邮箱验证码",
		});

		expect(parsed.stages).toEqual([]);
		expect(parsed.enabled).toBe(true);
		expect(parsed.alertOnFailure).toBe(true);
		expect(parsed.silenceWindowSeconds).toBe(0);
	});

	it("静默窗口越界被拒绝（0–86400）", () => {
		expect(
			pushPolicyCreateSchema.safeParse({
				code: "scene",
				name: "场景",
				silenceWindowSeconds: 86_401,
			}).success,
		).toBe(false);
	});

	it("stages 里的 channelIds 必须是字符串数组", () => {
		expect(
			pushPolicyCreateSchema.safeParse({
				code: "scene",
				name: "场景",
				stages: [{ channelIds: [1] }],
			}).success,
		).toBe(false);
	});

	it("缺 code 被拒绝", () => {
		expect(pushPolicyCreateSchema.safeParse({ name: "场景" }).success).toBe(
			false,
		);
	});
});

describe("pushPolicyUpdateSchema", () => {
	it("只传 id 即通过", () => {
		expect(pushPolicyUpdateSchema.safeParse({ id: "p-1" }).success).toBe(true);
	});

	it("缺 id 被拒绝", () => {
		expect(pushPolicyUpdateSchema.safeParse({ name: "场景" }).success).toBe(
			false,
		);
	});

	it("更新入参不含 code", () => {
		expect(
			pushPolicyUpdateSchema.parse({ id: "p-1", code: "other" }),
		).not.toHaveProperty("code");
	});
});

describe("pushTemplateCreateSchema", () => {
	it("合法模板通过校验并补默认值", () => {
		const parsed = pushTemplateCreateSchema.parse({
			code: "email-verify-code",
			name: "验证码邮件",
			content: "验证码 {{code}}",
		});

		expect(parsed.format).toBe("text");
		expect(parsed.variables).toEqual([]);
		expect(parsed.enabled).toBe(true);
	});

	it("缺正文被拒绝", () => {
		expect(
			pushTemplateCreateSchema.safeParse({
				code: "tpl",
				name: "模板",
				content: "",
			}).success,
		).toBe(false);
	});

	it("format 非法枚举被拒绝", () => {
		expect(
			pushTemplateCreateSchema.safeParse({
				code: "tpl",
				name: "模板",
				content: "x",
				format: "pdf",
			}).success,
		).toBe(false);
	});

	it("标题超长被拒绝（≤300）", () => {
		expect(
			pushTemplateCreateSchema.safeParse({
				code: "tpl",
				name: "模板",
				content: "x",
				title: "a".repeat(301),
			}).success,
		).toBe(false);
	});

	it("名称超长被拒绝（≤100）", () => {
		expect(
			pushTemplateCreateSchema.safeParse({
				code: "tpl",
				name: "a".repeat(101),
				content: "x",
			}).success,
		).toBe(false);
	});
});

describe("pushTemplateUpdateSchema", () => {
	it("只传 id 即通过", () => {
		expect(pushTemplateUpdateSchema.safeParse({ id: "t-1" }).success).toBe(
			true,
		);
	});

	it("缺 id 被拒绝", () => {
		expect(pushTemplateUpdateSchema.safeParse({ content: "x" }).success).toBe(
			false,
		);
	});
});

describe("pushListSchema", () => {
	it("空入参使用默认分页（第 1 页 20 条）", () => {
		const parsed = pushListSchema.parse({});

		expect(parsed.page).toBe(1);
		expect(parsed.pageSize).toBe(20);
	});

	it("每页条数超过 100 被拒绝", () => {
		expect(pushListSchema.safeParse({ pageSize: 101 }).success).toBe(false);
	});

	it("页码小于 1 被拒绝", () => {
		expect(pushListSchema.safeParse({ page: 0 }).success).toBe(false);
	});

	it("排序方向非法枚举被拒绝", () => {
		expect(pushListSchema.safeParse({ sortOrder: "asc" }).success).toBe(false);
	});

	it("type 与 scene 作为可选筛选项透传", () => {
		const parsed = pushListSchema.parse({ type: "email", scene: "verify" });

		expect(parsed.type).toBe("email");
		expect(parsed.scene).toBe("verify");
	});
});

describe("pushTestSendSchema", () => {
	it("合法测试发送通过校验", () => {
		expect(
			pushTestSendSchema.safeParse({
				channelId: "c-1",
				content: "测试内容",
			}).success,
		).toBe(true);
	});

	it("缺渠道被拒绝", () => {
		expect(pushTestSendSchema.safeParse({ content: "x" }).success).toBe(false);
	});

	it("缺内容被拒绝", () => {
		expect(pushTestSendSchema.safeParse({ channelId: "c-1" }).success).toBe(
			false,
		);
	});

	it("标题超长被拒绝", () => {
		expect(
			pushTestSendSchema.safeParse({
				channelId: "c-1",
				content: "x",
				title: "a".repeat(301),
			}).success,
		).toBe(false);
	});
});

describe("pushIdSchema / pushResendSchema", () => {
	it("空 id 被拒绝", () => {
		expect(pushIdSchema.safeParse({ id: "" }).success).toBe(false);
	});

	it("合法 id 通过", () => {
		expect(pushIdSchema.safeParse({ id: "c-1" }).success).toBe(true);
		expect(pushResendSchema.safeParse({ id: "d-1" }).success).toBe(true);
	});
});
