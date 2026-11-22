/**
 * 推送模块入参校验（单一来源）：服务层与 Server Function 共用，类型用 `z.infer` 派生
 */
import { z } from "zod";

/** 渠道类型枚举 */
export const pushChannelTypeSchema = z.enum([
	"email",
	"sms",
	"dingtalk",
	"wecom",
	"feishu",
	"http",
]);

/** 渠道凭据：按类型取用，全部可选 */
export const pushChannelSecretSchema = z.object({
	password: z.string().optional(),
	accessKeyId: z.string().optional(),
	accessKeySecret: z.string().optional(),
	token: z.string().optional(),
	username: z.string().optional(),
});

/** 邮件渠道配置 */
const emailConfigSchema = z.object({
	type: z.literal("email"),
	host: z.string().min(1, "请填写 SMTP 主机"),
	port: z.number().int().min(1).max(65535),
	secure: z.boolean(),
	user: z.string(),
	from: z.string().min(1, "请填写发件人"),
	replyTo: z.string().optional(),
});

/** 短信模板条目 */
const smsTemplateSchema = z.object({
	code: z.string().min(1, "模板标识必填"),
	templateId: z.string().min(1, "服务商模板 ID 必填"),
	variableKeys: z.array(z.string()),
	signName: z.string().optional(),
	description: z.string().optional(),
});

/** 短信渠道配置 */
const smsConfigSchema = z.object({
	type: z.literal("sms"),
	signName: z.string(),
	region: z.string().optional(),
	templates: z.array(smsTemplateSchema),
});

/** 群机器人渠道配置 */
const robotConfigSchema = z.object({
	type: z.enum(["dingtalk", "wecom", "feishu"]),
	messageType: z.enum(["text", "markdown"]).optional(),
});

/** 通用 HTTP 渠道配置 */
const httpConfigSchema = z.object({
	type: z.literal("http"),
	method: z.enum(["GET", "POST", "PUT"]),
	headers: z.record(z.string(), z.string()).optional(),
	bodyTemplate: z.string().optional(),
	auth: z.object({
		type: z.enum(["none", "bearer", "basic", "hmac"]),
		token: z.string().optional(),
	}),
	timeoutMs: z.number().int().min(1000).max(120_000).optional(),
	successPath: z.string().optional(),
});

/** 渠道配置判别联合 */
export const pushChannelConfigSchema = z.discriminatedUnion("type", [
	emailConfigSchema,
	smsConfigSchema,
	robotConfigSchema,
	httpConfigSchema,
]);

/** 新建渠道 */
export const pushChannelCreateSchema = z.object({
	code: z
		.string()
		.min(1, "标识必填")
		.max(50)
		.regex(/^[a-z0-9][a-z0-9-]*$/, "只允许小写字母、数字与中划线"),
	name: z.string().min(1, "名称必填").max(100),
	type: pushChannelTypeSchema,
	enabled: z.boolean().default(true),
	target: z.string().max(1000).optional(),
	secret: pushChannelSecretSchema.optional(),
	config: pushChannelConfigSchema,
	description: z.string().optional(),
});

/** 更新渠道（code 不允许改：它是策略与代码引用的稳定标识） */
export const pushChannelUpdateSchema = pushChannelCreateSchema
	.omit({ code: true })
	.partial()
	.extend({ id: z.string().min(1) });

/** 策略的渠道组 */
export const policyStageSchema = z.object({
	channelIds: z.array(z.string()),
	label: z.string().optional(),
});

/** 新建策略 */
export const pushPolicyCreateSchema = z.object({
	code: z
		.string()
		.min(1, "场景标识必填")
		.max(50)
		.regex(/^[a-z0-9][a-z0-9-]*$/, "只允许小写字母、数字与中划线"),
	name: z.string().min(1, "名称必填").max(100),
	stages: z.array(policyStageSchema).default([]),
	templateCode: z.string().optional(),
	alertOnFailure: z.boolean().default(true),
	silenceWindowSeconds: z.number().int().min(0).max(86_400).default(0),
	enabled: z.boolean().default(true),
	description: z.string().optional(),
});

/** 更新策略 */
export const pushPolicyUpdateSchema = pushPolicyCreateSchema
	.omit({ code: true })
	.partial()
	.extend({ id: z.string().min(1) });

/** 新建模板 */
export const pushTemplateCreateSchema = z.object({
	code: z
		.string()
		.min(1, "标识必填")
		.max(50)
		.regex(/^[a-z0-9][a-z0-9-]*$/, "只允许小写字母、数字与中划线"),
	name: z.string().min(1, "名称必填").max(100),
	channelType: pushChannelTypeSchema.optional(),
	format: z.enum(["text", "markdown", "html"]).default("text"),
	title: z.string().max(300).optional(),
	content: z.string().min(1, "正文必填"),
	variables: z.array(z.string()).default([]),
	enabled: z.boolean().default(true),
	description: z.string().optional(),
});

/** 更新模板 */
export const pushTemplateUpdateSchema = pushTemplateCreateSchema
	.omit({ code: true })
	.partial()
	.extend({ id: z.string().min(1) });

/** 通用 id 入参 */
export const pushIdSchema = z.object({ id: z.string().min(1) });

/** 列表筛选 */
export const pushListSchema = z.object({
	page: z.number().int().min(1).default(1),
	pageSize: z.number().int().min(1).max(100).default(20),
	sortField: z.string().optional(),
	sortOrder: z.enum(["ascend", "descend"]).optional(),
	keyword: z.string().optional(),
	/** 渠道 / 模板按类型过滤，投递记录按状态过滤（字段名复用 type） */
	type: z.string().optional(),
	/** 投递记录按场景过滤 */
	scene: z.string().optional(),
});

/** 测试发送 */
export const pushTestSendSchema = z.object({
	channelId: z.string().min(1, "请选择渠道"),
	/** 地址类渠道的接收地址；端点类渠道留空 */
	address: z.string().optional(),
	title: z.string().max(300).optional(),
	content: z.string().min(1, "请填写测试内容"),
});

/** 重发 */
export const pushResendSchema = z.object({ id: z.string().min(1) });
