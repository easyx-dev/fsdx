/**
 * 验证码模块测试：发送 + 校验
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

const { mockPushSend } = vi.hoisted(() => ({ mockPushSend: vi.fn() }));
vi.mock("#/services/push/push.server", () => ({ send: mockPushSend }));

const { mockGetConfig } = vi.hoisted(() => ({
	mockGetConfig: vi.fn().mockResolvedValue(""),
}));
vi.mock("#/shared-services/config/config.server", () => ({
	getConfig: mockGetConfig,
}));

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
	recordVerifyFailure,
	VERIFY_FAILURE_LIMIT,
} from "#/services/captcha/captcha.ratelimit";
import {
	CAPTCHA_INVALID_MESSAGE,
	CAPTCHA_LOCKED_MESSAGE,
	cleanExpiredCaptchaCodes,
	createImageCaptcha,
	isCaptchaVerifyLocked,
	sendCaptcha,
	verifyCaptcha,
	verifyCaptchaForUser,
	verifyImageCaptcha,
} from "#/services/captcha/captcha.server";

beforeEach(async () => {
	// 限流计数跨用例残留会让后面的 verify 用例提前进锁定态
	await clearRateLimits();
});

describe("sendCaptcha（邮箱）", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
		mockGetConfig.mockResolvedValue("测试站点");
	});

	it("首次发送成功：走 email-verify-code 场景并带验证码模板变量", async () => {
		mockRows.mockResolvedValue([]);
		mockPushSend.mockResolvedValue({ delivered: 1, failed: 0, skipped: 0 });

		const result = await sendCaptcha("email", "user@test.com");

		expect(result.success).toBe(true);
		expect(result.message).toBe("验证码已发送");
		expect(mockDb.insert).toHaveBeenCalled();
		const sent = mockPushSend.mock.calls[0][0] as {
			scene: string;
			recipients: { kind: string; address: string }[];
			variables: Record<string, string>;
			templateCode: string;
		};
		expect(sent.scene).toBe("email-verify-code");
		expect(sent.recipients).toEqual([
			{ kind: "email", address: "user@test.com" },
		]);
		expect(sent.templateCode).toBe("verify-code-email");
		expect(sent.variables.code).toMatch(/^\d{6}$/);
		expect(sent.variables.site_name).toBe("测试站点");
	});

	it("60 秒内重复发送被拦截", async () => {
		mockRows.mockResolvedValue([{ id: "recent" }]);

		const result = await sendCaptcha("email", "user@test.com");
		expect(result.success).toBe(false);
		expect(result.message).toBe("发送过于频繁，请稍后再试");
	});

	it("投递未成功时返回失败文案（含渠道配置提示）", async () => {
		mockRows.mockResolvedValue([]);
		mockPushSend.mockResolvedValue({ delivered: 0, failed: 0, skipped: 1 });

		const result = await sendCaptcha("email", "user@test.com");

		expect(result.success).toBe(false);
		expect(result.message).toContain("邮件发送失败");
	});

	it("同一 IP 超出每小时配额后被拦截，且不再落库与发信", async () => {
		mockRows.mockResolvedValue([]);
		mockPushSend.mockResolvedValue({ delivered: 1, failed: 0, skipped: 0 });
		const ip = "203.0.113.9";

		for (let i = 0; i < CAPTCHA_SEND_IP_LIMIT.PER_HOUR; i++) {
			const ok = await sendCaptcha("email", `u${i}@test.com`, { ip });
			expect(ok.success).toBe(true);
		}
		mockDb.insert.mockClear();
		mockPushSend.mockClear();

		const denied = await sendCaptcha("email", "last@test.com", { ip });

		expect(denied.success).toBe(false);
		expect(denied.message).toBe("请求过于频繁，请稍后再试");
		expect(mockDb.insert).not.toHaveBeenCalled();
		expect(mockPushSend).not.toHaveBeenCalled();
	});

	it("目标维度已拦截时不占用 IP 配额", async () => {
		mockRows.mockResolvedValue([{ id: "recent" }]);
		const ip = "203.0.113.10";

		for (let i = 0; i < CAPTCHA_SEND_IP_LIMIT.PER_HOUR; i++) {
			await sendCaptcha("email", "same@test.com", { ip });
		}

		mockRows.mockResolvedValue([]);
		mockPushSend.mockResolvedValue({ delivered: 1, failed: 0, skipped: 0 });
		const result = await sendCaptcha("email", "fresh@test.com", { ip });
		expect(result.success).toBe(true);
	});
});

describe("sendCaptcha（短信路径）", () => {
	beforeEach(async () => {
		vi.clearAllMocks();
	});

	it("短信发送成功返回成功", async () => {
		mockRows.mockResolvedValue([]);
		mockPushSend.mockResolvedValue({ delivered: 1, failed: 0, skipped: 0 });

		const result = await sendCaptcha("sms", "13800138000");

		expect(result.success).toBe(true);
		expect(mockDb.insert).toHaveBeenCalled();
		const sent = mockPushSend.mock.calls[0][0] as {
			recipients: { kind: string; address: string }[];
		};
		expect(sent.recipients).toEqual([{ kind: "sms", address: "13800138000" }]);
	});

	it("投递失败时返回失败文案", async () => {
		mockRows.mockResolvedValue([]);
		mockPushSend.mockResolvedValue({ delivered: 0, failed: 1, skipped: 0 });

		const result = await sendCaptcha("sms", "13800138000");

		expect(result.success).toBe(false);
		expect(result.message).toContain("短信发送失败");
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

describe("isCaptchaVerifyLocked", () => {
	it("无失败记录时不锁定", async () => {
		expect(await isCaptchaVerifyLocked("email", "lock-none@test.com")).toBe(
			false,
		);
	});

	it("失败次数达上限后锁定", async () => {
		const target = "lock-max@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await recordVerifyFailure("email", target);
		}

		expect(await isCaptchaVerifyLocked("email", target)).toBe(true);
	});

	it("上限减一次时仍未锁定", async () => {
		const target = "lock-max-minus@test.com";
		for (let i = 1; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await recordVerifyFailure("email", target);
		}

		expect(await isCaptchaVerifyLocked("email", target)).toBe(false);
	});

	it("锁定状态按 type 与 target 隔离", async () => {
		const target = "lock-scope@test.com";
		for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
			await recordVerifyFailure("email", target);
		}

		expect(await isCaptchaVerifyLocked("sms", target)).toBe(false);
		expect(await isCaptchaVerifyLocked("email", "lock-other@test.com")).toBe(
			false,
		);
		expect(await isCaptchaVerifyLocked("email", target)).toBe(true);
	});

	it("窗口过期后自动解锁", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		try {
			const target = "lock-window@test.com";
			for (let i = 0; i < VERIFY_FAILURE_LIMIT.MAX; i++) {
				await recordVerifyFailure("email", target);
			}
			expect(await isCaptchaVerifyLocked("email", target)).toBe(true);

			await vi.advanceTimersByTimeAsync(
				(VERIFY_FAILURE_LIMIT.WINDOW + 1) * 1000,
			);
			expect(await isCaptchaVerifyLocked("email", target)).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});
});
