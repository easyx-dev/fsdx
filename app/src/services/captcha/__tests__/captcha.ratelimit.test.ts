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

beforeEach(() => {
	clearRateLimits();
});

describe("consumeImageCaptchaQuota", () => {
	it("无 IP 时放行（无从计数，降级告警由 getClientIp 负责）", () => {
		expect(consumeImageCaptchaQuota(undefined)).toBe(false);
	});

	it("同一 IP 在每分钟限额内放行，超出后拒绝", () => {
		const ip = "203.0.113.1";
		for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_MINUTE; i++) {
			expect(consumeImageCaptchaQuota(ip)).toBe(false);
		}
		expect(consumeImageCaptchaQuota(ip)).toBe(true);
	});

	it("不同 IP 的计数互不影响", () => {
		for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_MINUTE; i++) {
			consumeImageCaptchaQuota("203.0.113.2");
		}
		expect(consumeImageCaptchaQuota("203.0.113.2")).toBe(true);
		expect(consumeImageCaptchaQuota("203.0.113.3")).toBe(false);
	});

	it("被分钟额度拒绝的请求不消耗小时额度", () => {
		vi.useFakeTimers();
		try {
			const ip = "203.0.113.5";
			for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_MINUTE; i++) {
				expect(consumeImageCaptchaQuota(ip)).toBe(false);
			}
			// 数量超过小时限额：全部落在分钟窗口上被拒
			for (let i = 0; i < IMAGE_CAPTCHA_LIMIT.PER_HOUR; i++) {
				expect(consumeImageCaptchaQuota(ip)).toBe(true);
			}

			// 分钟窗口滑过后应重新放行：若被拒请求也计进了小时窗口，这里会继续被挡
			vi.advanceTimersByTime(61_000);
			expect(consumeImageCaptchaQuota(ip)).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("consumeSendQuota", () => {
	it("无 IP 时不计配额", () => {
		expect(consumeSendQuota(undefined)).toBe(false);
	});

	it("同一 IP 在每小时限额内放行，超出后拒绝", () => {
		const ip = "203.0.113.4";
		for (let i = 0; i < CAPTCHA_SEND_IP_LIMIT.PER_HOUR; i++) {
			expect(consumeSendQuota(ip)).toBe(false);
		}
		expect(consumeSendQuota(ip)).toBe(true);
	});
});

describe("试错锁定", () => {
	it("未达上限前不锁定，达上限后锁定", () => {
		const target = "user@test.com";
		for (let i = 1; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			recordVerifyFailure("email", target);
			expect(isVerifyLocked("email", target)).toBe(false);
		}
		recordVerifyFailure("email", target);
		expect(isVerifyLocked("email", target)).toBe(true);
	});

	it("校验通过后清除计数即解锁", () => {
		const target = "user@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			recordVerifyFailure("email", target);
		}
		expect(isVerifyLocked("email", target)).toBe(true);

		clearVerifyFailures("email", target);
		expect(isVerifyLocked("email", target)).toBe(false);
	});

	it("不同类型 / 目标之间互不影响", () => {
		const target = "user@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			recordVerifyFailure("email", target);
		}
		expect(isVerifyLocked("image", target)).toBe(false);
		expect(isVerifyLocked("email", "other@test.com")).toBe(false);
	});

	it("达上限后继续失败不再累加（窗口过期即解锁）", () => {
		vi.useFakeTimers();
		try {
			const target = "user@test.com";
			for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX + 3; i++) {
				recordVerifyFailure("email", target);
			}
			expect(isVerifyLocked("email", target)).toBe(true);

			vi.advanceTimersByTime(VERIFY_FAILURE_LIMIT.WINDOW + 1);
			expect(isVerifyLocked("email", target)).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});
