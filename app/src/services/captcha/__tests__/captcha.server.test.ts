/**
 * 验证码模块测试：发送 + 校验
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const { mockSendCaptchaMail } = vi.hoisted(() => ({
	mockSendCaptchaMail: vi.fn(),
}));
vi.mock("#/shared-services/mail", () => ({
	sendCaptchaMail: mockSendCaptchaMail,
}));

const { mockSendSms } = vi.hoisted(() => ({
	mockSendSms: vi.fn(),
}));
vi.mock("#/shared-services/sms", () => ({ sendSms: mockSendSms }));

const { mockCreateCaptcha } = vi.hoisted(() => ({
	mockCreateCaptcha: vi.fn(),
}));
vi.mock("../captcha", () => ({ create: mockCreateCaptcha }));

const { mockDb, mockRows } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
		offset: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});
	return {
		mockRows: rows,
		mockDb: {
			select: vi.fn(() => chain),
			$count: vi.fn(),
			insert: vi.fn(() => ({ values: vi.fn(() => ({ returning: vi.fn() })) })),
			update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
			delete: vi.fn(() => ({ where: vi.fn() })),
		},
	};
});
vi.mock("#/db", () => ({ db: mockDb }));

import {
	CAPTCHA_SEND_IP_LIMIT,
	clearRateLimits,
	VERIFY_FAILURE_LIMIT,
} from "#/services/captcha/captcha.ratelimit";
import {
	CAPTCHA_INVALID_MESSAGE,
	CAPTCHA_LOCKED_MESSAGE,
	cleanExpiredCaptchaCodes,
	createImageCaptcha,
	sendCaptcha,
	verifyCaptcha,
	verifyCaptchaForUser,
	verifyImageCaptcha,
} from "#/services/captcha/captcha.server";

beforeEach(() => {
	// 限流计数跨用例残留会让后面的 verify 用例提前进锁定态
	clearRateLimits();
});

describe("sendCaptcha", () => {
	beforeEach(() => vi.clearAllMocks());

	it("首次发送成功", async () => {
		mockRows.mockResolvedValue([]);
		mockSendCaptchaMail.mockResolvedValue(true);

		const result = await sendCaptcha("email", "user@test.com");
		expect(result.success).toBe(true);
		expect(result.message).toBe("验证码已发送");
		expect(mockDb.insert).toHaveBeenCalled();
	});

	it("60 秒内重复发送被拦截", async () => {
		mockRows.mockResolvedValue([{ id: "recent" }]);

		const result = await sendCaptcha("email", "user@test.com");
		expect(result.success).toBe(false);
		expect(result.message).toBe("发送过于频繁，请稍后再试");
	});

	it("邮件发送失败返回 false", async () => {
		mockRows.mockResolvedValue([]);
		mockSendCaptchaMail.mockResolvedValue(false);

		const result = await sendCaptcha("email", "user@test.com");
		expect(result.success).toBe(false);
		expect(result.message).toBe("邮件发送失败");
	});
});

describe("verifyCaptcha", () => {
	beforeEach(() => vi.clearAllMocks());
	it("正确验证码返回 true 并标记已使用", async () => {
		mockRows.mockResolvedValue([{ id: "cap-1" }]);

		const result = await verifyCaptcha("email", "u@t.com", "123456");
		expect(result).toBe(true);
		expect(mockDb.update).toHaveBeenCalled();
	});

	it("错误验证码返回 false", async () => {
		mockRows.mockResolvedValue([]);

		const result = await verifyCaptcha("email", "u@t.com", "wrong");
		expect(result).toBe(false);
	});

	it("不存在的验证码返回 false", async () => {
		mockRows.mockResolvedValue([]);

		const result = await verifyCaptcha("email", "u@t.com", "000000");
		expect(result).toBe(false);
	});

	it("连续失败达上限后不再查库，直接判失败", async () => {
		mockRows.mockResolvedValue([]);
		const target = "lock@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await verifyCaptcha("email", target, "wrong");
		}
		mockDb.select.mockClear();

		const result = await verifyCaptcha("email", target, "123456");

		expect(result).toBe(false);
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("校验通过后解除该目标的失败计数", async () => {
		const target = "recover@test.com";
		mockRows.mockResolvedValue([]);
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX - 1; i++) {
			await verifyCaptcha("email", target, "wrong");
		}
		mockRows.mockResolvedValue([{ id: "cap-2" }]);
		expect(await verifyCaptcha("email", target, "123456")).toBe(true);

		// 计数已清零：再次失败不会立即进锁定态
		mockRows.mockResolvedValue([]);
		mockDb.select.mockClear();
		await verifyCaptcha("email", target, "wrong");
		expect(mockDb.select).toHaveBeenCalled();
	});
});

describe("verifyCaptchaForUser", () => {
	beforeEach(() => vi.clearAllMocks());

	it("校验通过返回 ok", async () => {
		mockRows.mockResolvedValue([{ id: "cap-1" }]);

		expect(await verifyCaptchaForUser("email", "u@t.com", "123456")).toEqual({
			ok: true,
		});
	});

	it("码错返回验证码错误文案", async () => {
		mockRows.mockResolvedValue([]);

		expect(await verifyCaptchaForUser("email", "u@t.com", "wrong")).toEqual({
			ok: false,
			message: CAPTCHA_INVALID_MESSAGE,
		});
	});

	it("锁定态返回锁定文案且不再查库（正确码也不放行）", async () => {
		mockRows.mockResolvedValue([]);
		const target = "locked@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await verifyCaptcha("email", target, "wrong");
		}
		mockDb.select.mockClear();
		mockRows.mockResolvedValue([{ id: "cap-1" }]);

		const result = await verifyCaptchaForUser("email", target, "123456");

		expect(result).toEqual({ ok: false, message: CAPTCHA_LOCKED_MESSAGE });
		expect(mockDb.select).not.toHaveBeenCalled();
	});
});

describe("sendCaptcha 的 IP 配额", () => {
	beforeEach(() => vi.clearAllMocks());

	it("同一 IP 超出每小时配额后被拦截，且不再落库与发信", async () => {
		mockRows.mockResolvedValue([]);
		mockSendCaptchaMail.mockResolvedValue(true);
		const ip = "203.0.113.9";

		for (let i = 0; i < CAPTCHA_SEND_IP_LIMIT.PER_HOUR; i++) {
			const ok = await sendCaptcha("email", `u${i}@test.com`, { ip });
			expect(ok.success).toBe(true);
		}
		mockDb.insert.mockClear();
		mockSendCaptchaMail.mockClear();

		const denied = await sendCaptcha("email", "last@test.com", { ip });

		expect(denied.success).toBe(false);
		expect(denied.message).toBe("请求过于频繁，请稍后再试");
		expect(mockDb.insert).not.toHaveBeenCalled();
		expect(mockSendCaptchaMail).not.toHaveBeenCalled();
	});

	it("目标维度已拦截时不占用 IP 配额", async () => {
		// 库里已有 60 秒内的记录 → 直接回「发送过于频繁」，不进配额判定
		mockRows.mockResolvedValue([{ id: "recent" }]);
		const ip = "203.0.113.10";

		for (let i = 0; i < CAPTCHA_SEND_IP_LIMIT.PER_HOUR; i++) {
			await sendCaptcha("email", "same@test.com", { ip });
		}

		mockRows.mockResolvedValue([]);
		const result = await sendCaptcha("email", "fresh@test.com", { ip });
		expect(result.success).toBe(true);
	});
});

describe("sendCaptcha（短信路径）", () => {
	beforeEach(() => vi.clearAllMocks());

	it("短信发送成功返回成功", async () => {
		mockRows.mockResolvedValue([]);
		mockSendSms.mockResolvedValue(undefined);

		const result = await sendCaptcha("sms", "13800138000");

		expect(result.success).toBe(true);
		expect(mockSendSms).toHaveBeenCalledTimes(1);
		expect(mockDb.insert).toHaveBeenCalled();
	});

	it("短信发送抛错时返回失败并带出错误信息", async () => {
		mockRows.mockResolvedValue([]);
		mockSendSms.mockRejectedValue(new Error("短信通道异常"));

		const result = await sendCaptcha("sms", "13800138000");

		expect(result.success).toBe(false);
		expect(result.message).toBe("短信通道异常");
	});
});

describe("createImageCaptcha", () => {
	beforeEach(() => vi.clearAllMocks());

	it("生成 SVG 并落库，验证码转小写", async () => {
		mockCreateCaptcha.mockReturnValue({ data: "<svg>...</svg>", text: "AbCd" });
		const valuesMock = vi.fn();
		mockDb.insert.mockReturnValue({ values: valuesMock });

		const result = await createImageCaptcha();

		expect(result.svg).toBe("<svg>...</svg>");
		expect(result.token).toBeTruthy();
		const values = valuesMock.mock.calls[0][0] as Record<string, unknown>;
		expect(values).toMatchObject({
			type: "image",
			code: "abcd",
		});
		expect(values.expiredAt).toBeInstanceOf(Date);
	});
});

describe("verifyImageCaptcha", () => {
	beforeEach(() => vi.clearAllMocks());

	it("校验通过时返回 true 并标记已使用", async () => {
		mockRows.mockResolvedValue([{ id: "img-1" }]);

		const result = await verifyImageCaptcha("token-1", "aBcD");

		expect(result).toBe(true);
		expect(mockDb.update).toHaveBeenCalled();
	});

	it("大小写与空格归一后仍可校验通过", async () => {
		mockRows.mockResolvedValue([{ id: "img-1" }]);

		const result = await verifyImageCaptcha("token-1", "  ABCD  ");

		expect(result).toBe(true);
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("验证码不存在时返回 false", async () => {
		mockRows.mockResolvedValue([]);

		const result = await verifyImageCaptcha("token-1", "XXXX");

		expect(result).toBe(false);
	});

	it("同一 token 连续失败达上限后不再查库", async () => {
		mockRows.mockResolvedValue([]);
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await verifyImageCaptcha("token-lock", "XXXX");
		}
		mockDb.select.mockClear();

		const result = await verifyImageCaptcha("token-lock", "XXXX");

		expect(result).toBe(false);
		expect(mockDb.select).not.toHaveBeenCalled();
	});
});

describe("cleanExpiredCaptchaCodes", () => {
	beforeEach(() => vi.clearAllMocks());

	it("有过期记录时删除并返回条数", async () => {
		mockDb.$count.mockResolvedValue(3);

		const count = await cleanExpiredCaptchaCodes();

		expect(count).toBe(3);
		expect(mockDb.delete).toHaveBeenCalledTimes(1);
	});

	it("无过期记录时不发删除语句", async () => {
		mockDb.$count.mockResolvedValue(0);

		const count = await cleanExpiredCaptchaCodes();

		expect(count).toBe(0);
		expect(mockDb.delete).not.toHaveBeenCalled();
	});
});
