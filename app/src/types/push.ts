/**
 * 推送系统领域类型：渠道 / 策略 / 模板 / 投递的共享形状
 *
 * 这些类型同时被 schema（jsonb 列 `.$type<>()`）与服务层引用，是数据形态的单一来源；
 * 运行时行为（状态机、退避、编排）不放这里。
 */

/** 渠道类型：决定适配器与配置结构 */
export type PushChannelType =
	| "email"
	| "sms"
	| "dingtalk"
	| "wecom"
	| "feishu"
	| "http";

/** 端点类渠道：接收人是渠道自身的目标地址，不需要外部地址 */
export const ENDPOINT_CHANNEL_TYPES: PushChannelType[] = [
	"dingtalk",
	"wecom",
	"feishu",
	"http",
];

/** 邮件渠道配置（不含凭据，凭据在 secret 列） */
export interface EmailChannelConfig {
	type: "email";
	host: string;
	port: number;
	secure: boolean;
	user: string;
	from: string;
	replyTo?: string;
}

/** 短信模板条目：服务商已审核的模板 + 变量顺序 */
export interface SmsTemplateEntry {
	/** 本地调用标识，渠道内唯一 */
	code: string;
	/** 阿里云 templateCode */
	templateId: string;
	/** 变量顺序：按此顺序从 variables 取值填入服务商模板 */
	variableKeys: string[];
	/** 覆盖渠道默认签名（同账号多签名） */
	signName?: string;
	description?: string;
}

/** 短信渠道配置（凭据在 secret 列） */
export interface SmsChannelConfig {
	type: "sms";
	signName: string;
	region?: string;
	templates: SmsTemplateEntry[];
}

/** 群机器人渠道配置 */
export interface RobotChannelConfig {
	type: "dingtalk" | "wecom" | "feishu";
	messageType?: "text" | "markdown";
}

/** 通用 HTTP 渠道配置 */
export interface HttpChannelConfig {
	type: "http";
	method: "GET" | "POST" | "PUT";
	headers?: Record<string, string>;
	bodyTemplate?: string;
	auth: { type: "none" | "bearer" | "basic" | "hmac"; token?: string };
	timeoutMs?: number;
	/** 响应 JSON 中的成功判定路径，为空则只看 2xx */
	successPath?: string;
}

/** 渠道配置判别联合：按 `type` 取用对应结构 */
export type PushChannelConfig =
	| EmailChannelConfig
	| SmsChannelConfig
	| RobotChannelConfig
	| HttpChannelConfig;

/** 渠道凭据：按渠道类型取用，明文存储（见 docs/push-system.md DR-1） */
export interface PushChannelSecret {
	/** 邮件 SMTP 密码 */
	password?: string;
	/** 阿里云 AccessKey */
	accessKeyId?: string;
	accessKeySecret?: string;
	/** 机器人加签密钥 / HTTP bearer 令牌 */
	token?: string;
	/** HTTP basic 认证 */
	username?: string;
}

/** 渠道快照：投递记录里留存的渠道标识，不含凭据 */
export interface ChannelSnapshot {
	code: string;
	name: string;
	type: PushChannelType;
}

/** 策略的一个渠道组：组内并行、组间按数组顺序降级 */
export interface PolicyStage {
	channelIds: string[];
	/** 组名（管理端展示，如「主渠道」「备用」） */
	label?: string;
}

/** 模板格式 */
export type TemplateFormat = "text" | "markdown" | "html";

/** 投递状态 */
export type DeliveryStatus =
	| "pending"
	| "sending"
	| "success"
	| "failed"
	| "dead";

/** 投递失败归因：决定是否可重试（凭据错与网络抖动处置方式不同） */
export type PushErrorKind =
	| "auth"
	| "timeout"
	| "http_4xx"
	| "http_5xx"
	| "config"
	| "network"
	| "unknown";

/** 可重试的失败归因（其余一律判终态） */
export const RETRYABLE_ERROR_KINDS: PushErrorKind[] = [
	"timeout",
	"network",
	"http_5xx",
];

/** 待投递内容：重试时据此重建请求，不含凭据 */
export interface PushPayload {
	title?: string;
	content: string;
	/** 正文格式，决定邮件按 HTML 还是纯文本发送（来自模板 format） */
	format?: "text" | "markdown" | "html";
	/** 模板变量（短信按模板顺序取值） */
	variables?: Record<string, string>;
	/** 短信模板 code（渠道内） */
	templateCode?: string;
}

/** 两类接收人 */
export type PushRecipient =
	| { kind: "email" | "sms"; address: string }
	| { kind: "endpoint" };

/** 内存缓存里的用户配置不再承载通知地址（见 DR-3），此类型仅用于文档索引 */
export type PushAddressKind = "email" | "sms";
