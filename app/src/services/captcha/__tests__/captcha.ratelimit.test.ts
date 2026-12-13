/**
 * 验证码限流器测试：图片验证码获取、发送配额、试错锁定
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	CAPTCHA_SEND_IP_LIMIT,
	clearRateLimits,
	clearVerifyFailures,
	consumeImageCaptchaQuota,
	consumeSendQuota,
	IMAGE_CAPTCHA_LIMIT,
	isVerifyLocked,
	recordVerifyFailure,
	VERIFY_FAILURE_LIMIT,
} from "#/services/captcha/captcha.ratelimit";

beforeEach(async () => {
	await clearRateLimits();
});

describe("consumeImageCaptchaQuota", () => {
	it("无 IP 时放行（无从计数，降级告警由 getClientIp 负责）", async () => {
		expect(await consumeImageCaptchaQuota(undefined)).toBe(false);
	});

	it("同一 IP 在每分钟限额内放行，超出后拒绝", async () => {
		const ip = "203.0.113.1";
		for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_MINUTE; i++) {
			expect(await consumeImageCaptchaQuota(ip)).toBe(false);
		}
		expect(await consumeImageCaptchaQuota(ip)).toBe(true);
	});

	it("不同 IP 的计数互不影响", async () => {
		for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_MINUTE; i++) {
			await consumeImageCaptchaQuota("203.0.113.2");
		}
		expect(await consumeImageCaptchaQuota("203.0.113.2")).toBe(true);
		expect(await consumeImageCaptchaQuota("203.0.113.3")).toBe(false);
	});

	it("被分钟额度拒绝的请求不消耗小时额度", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		try {
			const ip = "203.0.113.5";
			for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_MINUTE; i++) {
				expect(await consumeImageCaptchaQuota(ip)).toBe(false);
			}
			// 数量超过小时限额：全部落在分钟窗口上被拒
			for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_HOUR; i++) {
				expect(await consumeImageCaptchaQuota(ip)).toBe(true);
			}

			// 分钟窗口滑过后应重新放行：若被拒请求也计进了小时窗口，这里会继续被挡
			await vi.advanceTimersByTimeAsync(61_000);
			expect(await consumeImageCaptchaQuota(ip)).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("consumeSendQuota", () => {
	it("无 IP 时不计配额", async () => {
		expect(await consumeSendQuota(undefined)).toBe(false);
	});

	it("同一 IP 在每小时限额内放行，超出后拒绝", async () => {
		const ip = "203.0.113.4";
		for (let i = 0; i < CAPTCHA_SEND_IP_LIMIT.PER_HOUR; i++) {
			expect(await consumeSendQuota(ip)).toBe(false);
		}
		expect(await consumeSendQuota(ip)).toBe(true);
	});
});

describe("试错锁定", () => {
	it("未达上限前不锁定，达上限后锁定", async () => {
		const target = "user@test.com";
		for (let i = 1; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await recordVerifyFailure("email", target);
			expect(await isVerifyLocked("email", target)).toBe(false);
		}
		await recordVerifyFailure("email", target);
		expect(await isVerifyLocked("email", target)).toBe(true);
	});

	it("校验通过后清除计数即解锁", async () => {
		const target = "user@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await recordVerifyFailure("email", target);
		}
		expect(await isVerifyLocked("email", target)).toBe(true);

		await clearVerifyFailures("email", target);
		expect(await isVerifyLocked("email", target)).toBe(false);
	});

	it("不同类型 / 目标之间互不影响", async () => {
		const target = "user@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await recordVerifyFailure("email", target);
		}
		expect(await isVerifyLocked("image", target)).toBe(false);
		expect(await isVerifyLocked("email", "other@test.com")).toBe(false);
	});

	it("达上限后继续失败不再累加（窗口过期即解锁）", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		try {
			const target = "user@test.com";
			for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX + 3; i++) {
				await recordVerifyFailure("email", target);
			}
			expect(await isVerifyLocked("email", target)).toBe(true);

			await vi.advanceTimersByTimeAsync(
				(VERIFY_FAILURE_LIMIT.WINDOW + 1) * 1000,
			);
			expect(await isVerifyLocked("email", target)).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});
