/**
 * 外部系统档案预置：启动时补齐内置档案（幂等）
 *
 * 预置只提供「合理默认策略」：未登记的 system 也能被记录（走默认值），
 * 但内置集成（AI 厂商、推送各渠道、Demo）应能直接在管理端看到并调整重试与采集级别。
 */
import { db } from "#/db/index";
import { externalTarget } from "#/db/schema";
import { invalidateExternalTargetPolicy } from "#/shared-services/external-observability/external-call.cache";
import { logger } from "#/shared-services/logger";
import type {
	ExternalCapture,
	ExternalTargetKind,
} from "#/types/external-call";

/** 预置档案定义 */
interface TargetPreset {
	code: string;
	name: string;
	kind: ExternalTargetKind;
	description: string;
	maxAttempts: number;
	capture: ExternalCapture;
	/** 是否在转终态时外流运维告警（已自带告警链路的系统应关闭，避免重复打扰） */
	alertOnFailure?: boolean;
}

/** 内置档案：与既有出站模块的 system 命名一一对应 */
const TARGET_PRESETS: TargetPreset[] = [
	{
		code: "ai",
		name: "AI 厂商",
		kind: "ai",
		description:
			"AI 厂商接口（模型列表拉取 / 对话生成）。生成类调用会产生副作用与费用，故不可重试",
		maxAttempts: 1,
		capture: "meta",
	},
	{
		code: "push.email",
		name: "推送 · 邮件",
		kind: "push",
		description: "SMTP 发信；失败可按投递记录重放",
		maxAttempts: 5,
		capture: "meta",
		// push 自身已有投递失败告警（onDeliveryDead），观测层不再重复外流
		alertOnFailure: false,
	},
	{
		code: "push.sms",
		name: "推送 · 短信",
		kind: "push",
		description: "短信服务商接口；失败可按投递记录重放",
		maxAttempts: 5,
		capture: "meta",
		// push 自身已有投递失败告警（onDeliveryDead），观测层不再重复外流
		alertOnFailure: false,
	},
	{
		code: "push.dingtalk",
		name: "推送 · 钉钉机器人",
		kind: "push",
		description: "群机器人 Webhook；失败可按投递记录重放",
		maxAttempts: 5,
		capture: "meta",
		// push 自身已有投递失败告警（onDeliveryDead），观测层不再重复外流
		alertOnFailure: false,
	},
	{
		code: "push.wecom",
		name: "推送 · 企微机器人",
		kind: "push",
		description: "群机器人 Webhook；失败可按投递记录重放",
		maxAttempts: 5,
		capture: "meta",
		// push 自身已有投递失败告警（onDeliveryDead），观测层不再重复外流
		alertOnFailure: false,
	},
	{
		code: "push.feishu",
		name: "推送 · 飞书机器人",
		kind: "push",
		description: "群机器人 Webhook；失败可按投递记录重放",
		maxAttempts: 5,
		capture: "meta",
		// push 自身已有投递失败告警（onDeliveryDead），观测层不再重复外流
		alertOnFailure: false,
	},
	{
		code: "push.http",
		name: "推送 · 自定义 HTTP",
		kind: "push",
		description: "自定义 HTTP 接口；失败可按投递记录重放",
		maxAttempts: 5,
		capture: "meta",
		// push 自身已有投递失败告警（onDeliveryDead），观测层不再重复外流
		alertOnFailure: false,
	},
	{
		code: "demo.mock",
		name: "Demo · 假外部系统",
		kind: "custom",
		description:
			"仅用于 Demo 调试台与单测，不起真实请求；采全量快照便于观察脱敏效果",
		maxAttempts: 3,
		capture: "full",
		alertOnFailure: false,
	},
];

/** 预置档案值（预置项不可删除，可编辑策略） */
function toRow(preset: TargetPreset) {
	return {
		code: preset.code,
		name: preset.name,
		kind: preset.kind,
		description: preset.description,
		maxAttempts: preset.maxAttempts,
		capture: preset.capture,
		alertOnFailure: preset.alertOnFailure ?? true,
		isSystem: true,
		enabled: true,
	};
}

/**
 * 补齐预置档案（幂等）
 * 不存在才插入——已存在的档案保留管理员的调参结果，不在每次启动时被覆盖
 */
export async function ensureExternalTargetPresets(): Promise<void> {
	await db
		.insert(externalTarget)
		.values(TARGET_PRESETS.map(toRow))
		.onConflictDoNothing();
	// 预置变更后策略缓存必须失效，否则新档案要等 TTL 到期才生效
	await invalidateExternalTargetPolicy();
	logger.debug({ count: TARGET_PRESETS.length }, "外部系统档案预置已就绪");
}
