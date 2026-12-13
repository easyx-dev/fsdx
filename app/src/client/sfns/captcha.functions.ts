/**
 * 验证码 Server Function 包装器：图片验证码生成 + 图片校验后发送邮箱验证码
 *
 * 两个入口都是公开接口（无需鉴权），IP 维度限流在此执行——服务层只管「发不发得出去」，
 * 不知道请求从哪来。
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { consumeImageCaptchaQuota } from "#/services/captcha/captcha.ratelimit";
import {
	CAPTCHA_LOCKED_MESSAGE,
	createImageCaptcha,
	isCaptchaVerifyLocked,
	sendCaptcha,
	verifyImageCaptcha,
} from "#/services/captcha/captcha.server";
import { RejectionError } from "#/utils/error-utils";
import { getClientIp } from "#/utils/request-ip.server";

/** 图片验证码校验 + 发送邮箱验证码入参（测试共用） */
export const sendCaptchaWithImageSchema = z.object({
	email: z.string().email("邮箱格式不正确"),
	imageToken: z.string().min(1, "图片验证码标识缺失"),
	imageCode: z.string().min(1, "请输入图片验证码"),
});

/** 被 IP 限流时的统一文案 */
const RATE_LIMITED_MESSAGE = "请求过于频繁，请稍后再试";

/**
 * 生成图片验证码（公开接口，无需鉴权）
 * 按 IP 限流：不限制则可被无限获取，既是渲染与落库的成本，也是「绕过图验刷验证码发送」的前置
 *
 * 拒绝抛 `RejectionError`：属预期结果，不该进系统异常日志与错误率（入口可被无限重放）
 */
export const getImageCaptchaSFn = createServerFn({ method: "GET" }).handler(
	async () => {
		if (await consumeImageCaptchaQuota(getClientIp())) {
			throw new RejectionError(RATE_LIMITED_MESSAGE);
		}
		return createImageCaptcha();
	},
);

/** 图片验证码校验 + 发送邮箱验证码 */
export const sendCaptchaWithImageVerificationSFn = createServerFn({
	method: "POST",
})
	.validator(sendCaptchaWithImageSchema)
	.handler(async ({ data: { email, imageToken, imageCode } }) => {
		// 锁定态与「码错了」分开回：锁定期内输入正确码也判失败，混用文案会让用户一直重试
		if (await isCaptchaVerifyLocked("image", imageToken)) {
			return { success: false, message: CAPTCHA_LOCKED_MESSAGE };
		}
		const valid = await verifyImageCaptcha(imageToken, imageCode);
		if (!valid) {
			return { success: false, message: "图片验证码错误或已过期" };
		}
		return sendCaptcha("email", email, { ip: getClientIp() });
	});
