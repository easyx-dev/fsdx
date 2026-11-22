/**
 * 投递执行器测试：抢占语义、成功/可重试/终态流转、回调与清理
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockClaimedRows, mockAdapter, mockHooksSpy } = vi.hoisted(
	() => {
		const claimed = vi.fn().mockResolvedValue([]);
		const updateChain: any = {
			set: vi.fn(() => updateChain),
			where: vi.fn(() => updateChain),
			returning: vi.fn(() => claimed()),
		};
		const execChain: any = {
			from: vi.fn(() => execChain),
			where: vi.fn(() => execChain),
			limit: vi.fn(() => execChain),
			orderBy: vi.fn(() => execChain),
		};
		Object.defineProperty(execChain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve([]).then(onFulfilled),
		});
		return {
			mockClaimedRows: claimed,
			mockAdapter: vi.fn(),
			mockHooksSpy: { onDeliveryDead: vi.fn(), onSceneExhausted: vi.fn() },
			mockDb: {
				update: vi.fn(() => updateChain),
				delete: vi.fn(() => execChain),
				$count: vi.fn().mockResolvedValue(0),
				select: vi.fn(() => execChain),
			},
		};
	},
);
vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/services/push/adapters", () => ({
	dispatchToAdapter: mockAdapter,
}));
vi.mock("#/services/push/push-config.server", () => ({
	getPolicyByCode: vi.fn().mockResolvedValue({ alertOnFailure: true }),
}));
vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock("#/shared-services/external-observability", () => ({
	logExternalRequest: vi.fn(),
}));
vi.mock("#/shared-services/metrics", () => ({
	pushDeliveryTotal: { inc: vi.fn() },
	pushDeliveryDurationSeconds: { observe: vi.fn() },
	pushChannelFailuresTotal: { inc: vi.fn() },
	pushQueueWaitSeconds: { observe: vi.fn() },
}));

import {
	attemptDelivery,
	cleanupDeliveries,
	parseRecipient,
	setPushHooks,
} from "#/services/push/push-dispatch.server";
import {
	pushChannelFailuresTotal,
	pushDeliveryTotal,
} from "#/shared-services/metrics";

/** 构造一条被抢占成功的投递记录 */
function claimedRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "d-1",
		batchId: "b-1",
		scene: "notification-default",
		stageIndex: 0,
		attempts: 1,
		maxAttempts: 5,
		title: "标题",
		content: "正文",
		recipient: "user@test.com",
		payload: { content: "正文", format: "text" },
		createdAt: new Date(),
		channelSnapshot: { code: "default-email", name: "默认邮件", type: "email" },
		...overrides,
	};
}

const channel = {
	code: "default-email",
	name: "默认邮件",
	type: "email" as const,
	target: null,
	secret: null,
	config: {
		type: "email" as const,
		host: "smtp.test",
		port: 587,
		secure: false,
		user: "",
		from: "a@test.com",
	},
};

beforeEach(() => {
	vi.clearAllMocks();
	mockClaimedRows.mockResolvedValue([]);
	setPushHooks({});
});

describe("parseRecipient", () => {
	it("按内容判定地址类与端点类接收人", () => {
		expect(parseRecipient("user@test.com")).toEqual({
			kind: "email",
			address: "user@test.com",
		});
		expect(parseRecipient("13800138000")).toEqual({
			kind: "sms",
			address: "13800138000",
		});
		expect(parseRecipient("channel:default-wecom")).toEqual({
			kind: "endpoint",
		});
	});
});

describe("attemptDelivery", () => {
	it("记录已被别处处理时不调用适配器", async () => {
		mockClaimedRows.mockResolvedValue([]);

		const attempt = await attemptDelivery("d-1", channel);

		expect(attempt.executed).toBe(false);
		expect(mockAdapter).not.toHaveBeenCalled();
	});

	it("成功时记 success 指标并推进状态", async () => {
		mockClaimedRows.mockResolvedValue([claimedRow()]);
		mockAdapter.mockResolvedValue({ ok: true, responseBody: "ok" });

		const attempt = await attemptDelivery("d-1", channel);

		expect(attempt).toEqual({ executed: true, status: "success" });
		expect(pushDeliveryTotal.inc).toHaveBeenCalledWith(
			expect.objectContaining({ status: "success" }),
		);
	});

	it("可重试失败时进入 failed 并给出下次重试时间", async () => {
		mockClaimedRows.mockResolvedValue([claimedRow({ attempts: 2 })]);
		mockAdapter.mockResolvedValue({
			ok: false,
			errorKind: "timeout",
			error: "超时",
		});

		await attemptDelivery("d-1", channel);

		expect(pushDeliveryTotal.inc).toHaveBeenCalledWith(
			expect.objectContaining({ status: "failed" }),
		);
		expect(pushChannelFailuresTotal.inc).toHaveBeenCalledWith(
			expect.objectContaining({ reason: "timeout" }),
		);
	});

	it("不可重试失败直接转终态，并触发 onDeliveryDead", async () => {
		mockClaimedRows.mockResolvedValue([claimedRow()]);
		mockAdapter.mockResolvedValue({
			ok: false,
			errorKind: "auth",
			error: "认证失败",
		});
		setPushHooks({ onDeliveryDead: mockHooksSpy.onDeliveryDead });

		await attemptDelivery("d-1", channel);

		expect(pushDeliveryTotal.inc).toHaveBeenCalledWith(
			expect.objectContaining({ status: "dead" }),
		);
		expect(mockHooksSpy.onDeliveryDead).toHaveBeenCalledWith(
			expect.objectContaining({
				channelCode: "default-email",
				errorKind: "auth",
			}),
		);
	});

	it("策略关闭失败告警时不触发运维通知（防递归的结构性保证）", async () => {
		const { getPolicyByCode } = await import(
			"#/services/push/push-config.server"
		);
		(getPolicyByCode as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
			alertOnFailure: false,
		});
		mockClaimedRows.mockResolvedValue([claimedRow()]);
		mockAdapter.mockResolvedValue({
			ok: false,
			errorKind: "auth",
			error: "认证失败",
		});
		setPushHooks({ onDeliveryDead: mockHooksSpy.onDeliveryDead });

		await attemptDelivery("d-1", channel);

		expect(mockHooksSpy.onDeliveryDead).not.toHaveBeenCalled();
	});

	it("测试发送（scene=test）失败时不惊动运维", async () => {
		mockClaimedRows.mockResolvedValue([claimedRow({ scene: "test" })]);
		mockAdapter.mockResolvedValue({
			ok: false,
			errorKind: "auth",
			error: "认证失败",
		});
		setPushHooks({ onDeliveryDead: mockHooksSpy.onDeliveryDead });

		await attemptDelivery("d-1", channel);

		expect(mockHooksSpy.onDeliveryDead).not.toHaveBeenCalled();
	});

	it("达到最大尝试次数时即使可重试也转终态", async () => {
		mockClaimedRows.mockResolvedValue([
			claimedRow({ attempts: 5, maxAttempts: 5 }),
		]);
		mockAdapter.mockResolvedValue({ ok: false, errorKind: "timeout" });

		await attemptDelivery("d-1", channel);

		expect(pushDeliveryTotal.inc).toHaveBeenCalledWith(
			expect.objectContaining({ status: "dead" }),
		);
	});
});

describe("cleanupDeliveries", () => {
	it("没有终态记录时不发删除语句", async () => {
		mockDb.$count.mockResolvedValue(0);

		const count = await cleanupDeliveries();

		expect(count).toBe(0);
		expect(mockDb.delete).not.toHaveBeenCalled();
	});

	it("有终态记录时删除并返回条数", async () => {
		mockDb.$count.mockResolvedValue(4);

		const count = await cleanupDeliveries();

		expect(count).toBe(4);
		expect(mockDb.delete).toHaveBeenCalledTimes(1);
	});
});
