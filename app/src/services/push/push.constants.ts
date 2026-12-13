/**
 * 推送系统的场景 / 预置数据 / 退避参数单一来源
 *
 * 预置数据的引用关系：策略用**渠道 code** 声明阶梯（预置数据的可读性与幂等重建都依赖 code），
 * 播种时再解析成渠道 id——因此这里不需要、也不允许写 uuid。
 */

/** 场景标识：调用方以它选中策略 */
export const PUSH_SCENES = {
	/** 邮箱验证码（注册 / 找回密码）：关键链路，禁不起静默 */
	emailVerifyCode: "email-verify-code",
	/** 短信验证码：与邮箱验证码分开，便于两条链路各自配账号与告警 */
	smsVerifyCode: "sms-verify-code",
	/** 一般业务通知 */
	notificationDefault: "notification-default",
	/** 运维告警：自身失败不告警（防递归）、有静默窗口 */
	opsDefault: "ops-default",
} as const;

/** 场景标识枚举 */
export type PushScene = (typeof PUSH_SCENES)[keyof typeof PUSH_SCENES];

/** 预置渠道 code：代码里引用必须用这里，不要手写字符串 */
export const SYSTEM_CHANNEL_CODES = {
	email: "default-email",
	sms: "default-sms",
} as const;

/** 预置模板 code */
export const SYSTEM_TEMPLATE_CODES = {
	/** 邮箱验证码 */
	verifyCodeEmail: "verify-code-email",
	/** 运维告警邮件 */
	opsAlertEmail: "ops-alert-email",
} as const;

/** 投递与重试参数 */
export const PUSH_DELIVERY = {
	/** 单条投递的最大尝试次数 */
	MAX_ATTEMPTS: 5,
	/** 退避基数（秒）：delay = min(BASE * 2^(n-1), MAX) */
	RETRY_BASE_SECONDS: 60,
	/** 退避上限（秒） */
	RETRY_MAX_SECONDS: 30 * 60,
	/** 终态投递记录的保留天数，超期由清理任务硬删 */
	RETENTION_DAYS: 30,
	/** 单次重试扫描的批量上限 */
	RETRY_BATCH_LIMIT: 50,
	/** 单次投递失败的告警事件键 */
	CHANNEL_FAILED_EVENT: "push.channel.failed",
	/** 场景阶梯全部失败的事件键前缀（后接 scene） */
	SCENE_EXHAUSTED_EVENT_PREFIX: "push.scene.exhausted",
} as const;

/** 运维通知参数 */
export const PUSH_OPS = {
	/** 同一 eventKey 的静默窗口（秒） */
	SILENCE_WINDOW_SECONDS: 300,
	/** 运维收件地址的系统配置键（逗号分隔的邮箱列表） */
	RECIPIENTS_CONFIG_KEY: "ops_notify_recipients",
} as const;

/** 预置渠道定义：凭据为空、默认停用，由运维填写后启用 */
export const PRESET_CHANNELS: {
	code: string;
	name: string;
	type: "email" | "sms";
	description: string;
}[] = [
	{
		code: SYSTEM_CHANNEL_CODES.email,
		name: "默认邮件通道",
		type: "email",
		description: "SMTP 发信通道；启用前需在渠道管理填写主机与账号",
	},
	{
		code: SYSTEM_CHANNEL_CODES.sms,
		name: "默认短信通道",
		type: "sms",
		description: "阿里云短信通道；模板需先在服务商控制台审核通过",
	},
];

/**
 * 推送策略预置定义
 *
 * 阶梯用渠道 code 声明，播种时再解析为渠道 id；`code` 是场景键，不限于基座
 * 内置场景——宿主模块可用自己的场景键经 `ensurePushPolicyPresets()` 登记，
 * 通用推送模块因此不必硬编码任何业务场景。
 */
export interface PushPolicyPreset {
	code: string;
	name: string;
	/** 渠道组序列：每组是渠道 code 列表 */
	stages: { channelCodes: string[]; label?: string }[];
	alertOnFailure: boolean;
	silenceWindowSeconds: number;
	description: string;
}

/** 基座预置策略定义 */
export const PRESET_POLICIES: PushPolicyPreset[] = [
	{
		code: PUSH_SCENES.emailVerifyCode,
		name: "邮箱验证码",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.email], label: "主通道" }],
		alertOnFailure: true,
		silenceWindowSeconds: 0,
		description: "注册、找回密码的验证码投递；该通道不可用会导致上述功能失效",
	},
	{
		code: PUSH_SCENES.smsVerifyCode,
		name: "短信验证码",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.sms], label: "主通道" }],
		alertOnFailure: true,
		silenceWindowSeconds: 0,
		description: "短信验证码投递；该通道不可用会导致短信验证失败",
	},
	{
		code: PUSH_SCENES.notificationDefault,
		name: "一般业务通知",
		stages: [{ channelCodes: [SYSTEM_CHANNEL_CODES.email], label: "主通道" }],
		alertOnFailure: false,
		silenceWindowSeconds: 0,
		description: "站内信之外的外发通道；失败只记投递记录，不告警",
	},
	{
		code: PUSH_SCENES.opsDefault,
		name: "运维告警",
		stages: [
			{
				channelCodes: [SYSTEM_CHANNEL_CODES.email, SYSTEM_CHANNEL_CODES.sms],
				label: "主通道",
			},
		],
		// 运维策略必须关闭失败告警，否则运维通知自身失败会再次触发运维通知
		alertOnFailure: false,
		silenceWindowSeconds: PUSH_OPS.SILENCE_WINDOW_SECONDS,
		description: "系统级告警的投递通道；失败只记日志与指标，不再递归告警",
	},
];

/** 预置模板定义：预置项不可删除，但可在线编辑内容 */
export const PRESET_TEMPLATES: {
	code: string;
	name: string;
	channelType: "email";
	format: "text" | "html";
	title: string;
	content: string;
	variables: string[];
	description: string;
}[] = [
	{
		code: SYSTEM_TEMPLATE_CODES.verifyCodeEmail,
		name: "邮箱验证码",
		channelType: "email",
		format: "text",
		title: "{{site_name}} 验证码",
		content:
			"您的验证码是 {{code}}，{{expire_minutes}} 分钟内有效。若非本人操作请忽略本邮件。",
		variables: ["site_name", "code", "expire_minutes"],
		description: "注册与找回密码共用；占位符由调用方传入",
	},
	{
		code: SYSTEM_TEMPLATE_CODES.opsAlertEmail,
		name: "运维告警邮件",
		channelType: "email",
		format: "text",
		title: "[{{site_name}}] 运维告警：{{title}}",
		content: "{{content}}\n\n触发时间：{{time}}",
		variables: ["site_name", "title", "content", "time"],
		description: "运维通知的邮件正文；群机器人渠道不使用模板",
	},
];
