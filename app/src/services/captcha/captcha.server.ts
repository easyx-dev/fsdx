/**
 * 验证码模块：生成、发送、校验验证码
 * 防滥用三层：IP 维度限流（SFn 入口与发送前）→ 目标维度 60 秒间隔 → 单目标试错上限
 */
import { randomInt, randomUUID } from "node:crypto";
import { and, desc, eq, gt, lt } from "drizzle-orm";
import { db } from "#/db/index";
import { captchaCode } from "#/db/schema";
import {
	PUSH_SCENES,
	SYSTEM_TEMPLATE_CODES,
} from "#/services/push/push.constants";
import { send } from "#/services/push/push.server";
import { getConfig } from "#/shared-services/config/config.server";
import { logger } from "#/shared-services/logger";
import { create } from "./captcha";
import {
	clearVerifyFailures,
	consumeSendQuota,
	isVerifyLocked,
	recordVerifyFailure,
} from "./captcha.ratelimit";

/** 验证码有效期（5 分钟） */
const CAPTCHA_EXPIRE_MINUTES = 5;
/** 发送频率限制（60 秒） */
const SEND_INTERVAL_SECONDS = 60;
/** 图片验证码有效期（3 分钟） */
const IMAGE_CAPTCHA_EXPIRE_MINUTES = 3;
/** 过期验证码保留时长：留一天供排障，超过即由定时任务清理 */
const CAPTCHA_RETENTION_HOURS = 24;

/** 试错次数超限时的统一文案：与「验证码错误」区分开，否则用户在锁定期反复输码 */
export const CAPTCHA_LOCKED_MESSAGE = "尝试过于频繁，请稍后再试";

/** 验证码不匹配（或已过期、已使用）时的统一文案 */
export const CAPTCHA_INVALID_MESSAGE = "验证码错误或已过期";

/**
 * 该目标的验证码校验是否已锁定（试错次数达上限，窗口过后自动解锁）
 *
 * 锁定期间即使码正确也判失败，调用方需先问这一句才能给出正确提示。
 */
export function isCaptchaVerifyLocked(
	type: "email" | "sms" | "image",
	target: string,
): Promise<boolean> {
	return isVerifyLocked(type, target);
}

/** 图片验证码生成配置 */
const CAPTCHA_OPTIONS = {
	size: 4,
	noise: 3,
	color: true,
	fontSize: 48,
	width: 120,
	height: 42,
	ignoreChars: "0oO1iIlL",
} as const;

/**
 * 生成 6 位随机数字验证码
 * 必须用密码学安全随机：Math.random 可被观测推断，而验证码本身就是登录/重置密码的凭证
 */
function generateCode(): string {
	return String(randomInt(100000, 1000000));
}

/** 发送验证码的可选上下文 */
export interface SendCaptchaOptions {
	/** 请求来源 IP：有值时占用该 IP 的发送配额 */
	ip?: string;
}

export async function sendCaptcha(
	type: "email" | "sms",
	target: string,
	options: SendCaptchaOptions = {},
): Promise<{ success: boolean; message: string }> {
	// 检查发送频率
	const [recentCode] = await db
		.select()
		.from(captchaCode)
		.where(
			and(
				eq(captchaCode.type, type),
				eq(captchaCode.target, target),
				gt(
					captchaCode.createdAt,
					new Date(Date.now() - SEND_INTERVAL_SECONDS * 1000),
				),
			),
		)
		.limit(1);

	if (recentCode) {
		return { success: false, message: "发送过于频繁，请稍后再试" };
	}

	// 目标维度已放行才占 IP 配额：先判后计数，避免被拒的请求白吃共享出口额度
	if (await consumeSendQuota(options.ip)) {
		// 被拒请求可被无上限重放，日志只能进 debug（拒绝原因已回给调用方，滥用看图片验证码配额）
		logger.debug({ type, ip: options.ip }, "验证码发送被来源维度限流拦截");
		return { success: false, message: "请求过于频繁，请稍后再试" };
	}

	// 生成验证码
	const code = generateCode();
	const expiredAt = new Date(Date.now() + CAPTCHA_EXPIRE_MINUTES * 60 * 1000);

	// 存入数据库
	await db.insert(captchaCode).values({
		type,
		target,
		code,
		expiredAt,
	});

	// 发送验证码：邮箱走 email-verify-code 场景（关键链路，失败即告知用户）
	if (type === "email") {
		const siteName = (await getConfig("site_name")) || "系统";
		const result = await send({
			scene: PUSH_SCENES.emailVerifyCode,
			recipients: [{ kind: "email", address: target }],
			templateCode: SYSTEM_TEMPLATE_CODES.verifyCodeEmail,
			variables: {
				site_name: siteName,
				code,
				expire_minutes: String(CAPTCHA_EXPIRE_MINUTES),
			},
			content: code,
		});
		if (result.delivered === 0) {
			// target 为邮箱（PII），只记类型与跳过数
			logger.warn(
				{ type, skipped: result.skipped, failed: result.failed },
				"验证码邮件投递失败",
			);
			return {
				success: false,
				message: "邮件发送失败，请联系管理员检查邮件渠道配置",
			};
		}
	} else {
		const result = await send({
			scene: PUSH_SCENES.smsVerifyCode,
			recipients: [{ kind: "sms", address: target }],
			variables: { code },
			content: code,
		});
		if (result.delivered === 0) {
			logger.warn(
				{ type, skipped: result.skipped, failed: result.failed },
				"验证码短信投递失败",
			);
			return {
				success: false,
				message: "短信发送失败，请联系管理员检查短信渠道配置",
			};
		}
	}

	// 每次发送必现，按「per-call 一律禁 info」记为 debug；target 为 PII，只记类型
	logger.debug({ type }, "验证码发送成功");
	return { success: true, message: "验证码已发送" };
}

export async function verifyCaptcha(
	type: "email" | "sms",
	target: string,
	code: string,
): Promise<boolean> {
	// 试错次数达上限：不再查库，直接当失败（窗口过期自然解锁）
	if (await isVerifyLocked(type, target)) return false;

	const [record] = await db
		.select()
		.from(captchaCode)
		.where(
			and(
				eq(captchaCode.type, type),
				eq(captchaCode.target, target),
				eq(captchaCode.code, code),
				eq(captchaCode.used, false),
				gt(captchaCode.expiredAt, new Date()),
			),
		)
		.orderBy(desc(captchaCode.createdAt))
		.limit(1);

	if (!record) {
		await recordVerifyFailure(type, target);
		return false;
	}

	// 标记为已使用
	await db
		.update(captchaCode)
		.set({ used: true })
		.where(eq(captchaCode.id, record.id));

	await clearVerifyFailures(type, target);
	return true;
}

/**
 * 自助流程（注册 / 客户端找回密码 / 管理员找回密码）共用的校验入口
 *
 * 三个入口此前各自把失败统一回「验证码错误或已过期」，而锁定期内正确码也判失败——
 * 用户只能反复输码直到窗口过期。此处把锁定态与码错分开回。
 */
export async function verifyCaptchaForUser(
	type: "email" | "sms",
	target: string,
	code: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
	if (await isCaptchaVerifyLocked(type, target)) {
		return { ok: false, message: CAPTCHA_LOCKED_MESSAGE };
	}
	if (await verifyCaptcha(type, target, code)) return { ok: true };
	return { ok: false, message: CAPTCHA_INVALID_MESSAGE };
}

/**
 * 生成图片验证码：生成 SVG + 落库，返回 token 与 SVG 数据
 */
export async function createImageCaptcha(): Promise<{
	token: string;
	svg: string;
}> {
	const { data: svg, text } = create(CAPTCHA_OPTIONS);
	const token = randomUUID();
	const expiredAt = new Date(
		Date.now() + IMAGE_CAPTCHA_EXPIRE_MINUTES * 60 * 1000,
	);

	await db.insert(captchaCode).values({
		type: "image",
		target: token,
		code: text.toLowerCase(),
		expiredAt,
	});

	logger.debug({ token }, "图片验证码已生成");
	return { token, svg };
}

/**
 * 校验图片验证码：校验通过后标记已使用，返回是否成功
 */
export async function verifyImageCaptcha(
	imageToken: string,
	imageCode: string,
): Promise<boolean> {
	if (await isVerifyLocked("image", imageToken)) return false;

	const [record] = await db
		.select()
		.from(captchaCode)
		.where(
			and(
				eq(captchaCode.type, "image"),
				eq(captchaCode.target, imageToken),
				eq(captchaCode.code, imageCode.toLowerCase().trim()),
				eq(captchaCode.used, false),
				gt(captchaCode.expiredAt, new Date()),
			),
		)
		.limit(1);

	if (!record) {
		await recordVerifyFailure("image", imageToken);
		return false;
	}

	await db
		.update(captchaCode)
		.set({ used: true })
		.where(eq(captchaCode.id, record.id));

	await clearVerifyFailures("image", imageToken);
	logger.debug({ token: imageToken }, "图片验证码校验通过");
	return true;
}

/**
 * 清理过期验证码，返回清理条数
 *
 * 图片验证码是公开接口且每次调用都落库，不清理则表只增不减（且长期留存邮箱等 PII）。
 * 保留一天供排障；先统计后删除两条语句，避免把待删行读进应用内存。
 */
export async function cleanExpiredCaptchaCodes(): Promise<number> {
	const cutoff = new Date(
		Date.now() - CAPTCHA_RETENTION_HOURS * 60 * 60 * 1000,
	);
	const expired = lt(captchaCode.expiredAt, cutoff);

	const count = await db.$count(db.select().from(captchaCode).where(expired));
	if (count === 0) return 0;

	await db.delete(captchaCode).where(expired);
	return count;
}
