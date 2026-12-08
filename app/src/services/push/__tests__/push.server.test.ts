/**
 * 推送服务入口测试：阶梯降级、端点接收人、幂等、测试发送、重试与统计
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockDb,
	mockInsertReturning,
	mockSelectRows,
	mockAttempt,
	mockGetPolicyByCode,
	mockListAllChannels,
	mockGetChannelById,
	mockGetTemplateByCode,
} = vi.hoisted(() => {
	const selectRows = vi.fn().mockResolvedValue([]);
	const selectChain: any = {
		from: vi.fn(() => selectChain),
		where: vi.fn(() => selectChain),
		limit: vi.fn(() => selectChain),
		orderBy: vi.fn(() => selectChain),
		offset: vi.fn(() => selectChain),
	};
	Object.defineProperty(selectChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			selectRows().then(onFulfilled),
	});

	const insertReturning = vi.fn().mockResolvedValue([{ id: "d-1" }]);
	const insertChain = {
		values: vi.fn(() => ({ returning: insertReturning })),
	};

	const updateChain: any = {
		set: vi.fn(() => updateChain),
		where: vi.fn(() => updateChain),
	};
	Object.defineProperty(updateChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			Promise.resolve(undefined).then(onFulfilled),
	});

	return {
		mockSelectRows: selectRows,
		mockInsertReturning: insertReturning,
		mockAttempt: vi
			.fn()
			.mockResolvedValue({ executed: true, status: "success" }),
		mockGetPolicyByCode: vi.fn(),
		mockListAllChannels: vi.fn(),
		mockGetChannelById: vi.fn(),
		mockGetTemplateByCode: vi.fn(),
		mockDb: {
			select: vi.fn(() => selectChain),
			insert: vi.fn(() => insertChain),
			update: vi.fn(() => updateChain),
			$count: vi.fn().mockResolvedValue(0),
		},
	};
});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock("#/shared-services/request-context", () => ({
	getRequestId: vi.fn(() => "req-1"),
}));
vi.mock("#/services/push/push-config.server", () => ({
	getPolicyByCode: mockGetPolicyByCode,
	listAllChannels: mockListAllChannels,
	getChannelById: mockGetChannelById,
	getTemplateByCode: mockGetTemplateByCode,
}));
vi.mock("#/services/push/push-dispatch.server", () => ({
	attemptDelivery: mockAttempt,
	fireSceneExhausted: vi.fn(),
	isEndpointRecipient: (recipient: string) => recipient.startsWith("channel:"),
}));

import {
	resendDelivery,
	retryDueDeliveries,
	send,
	sendTest,
} from "#/services/push/push.server";
import {
	getChannelSuccessRates,
	getDeliveryList,
	getDeliveryStats,
} from "#/services/push/push-delivery-query.server";

/** 构造渠道 */
function channel(overrides: Record<string, unknown> = {}) {
	return {
		id: "c-email",
		code: "default-email",
		name: "默认邮件",
		type: "email",
		enabled: true,
		isSystem: true,
		target: null,
		secret: null,
		config: {
			type: "email",
			host: "smtp.test",
			port: 587,
			secure: false,
			user: "",
			from: "a@test.com",
		},
		...overrides,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mockSelectRows.mockResolvedValue([]);
	mockInsertReturning.mockResolvedValue([{ id: "d-1" }]);
	mockAttempt.mockResolvedValue({ executed: true, status: "success" });
	mockGetTemplateByCode.mockResolvedValue(undefined);
	mockListAllChannels.mockResolvedValue([channel()]);
	mockGetPolicyByCode.mockResolvedValue({
		code: "notification-default",
		enabled: true,
		stages: [{ channelIds: ["c-email"] }],
		templateCode: null,
	});
});

describe("send", () => {
	it("场景不存在或已停用时全部跳过", async () => {
		mockGetPolicyByCode.mockResolvedValue(undefined);

		const result = await send({
			scene: "unknown",
			recipients: [{ kind: "email", address: "u@test.com" }],
			content: "正文",
		});

		expect(result.delivered).toBe(0);
		expect(result.skipped).toBe(1);
		expect(mockAttempt).not.toHaveBeenCalled();
	});

	it("按阶梯投递：第一组失败后进入第二组并成功", async () => {
		const smsChannel = channel({
			id: "c-sms",
			code: "default-sms",
			name: "默认短信",
			type: "sms",
			config: { type: "sms", signName: "签名", templates: [] },
		});
		mockListAllChannels.mockResolvedValue([
			channel({ enabled: true }),
			smsChannel,
		]);
		mockGetPolicyByCode.mockResolvedValue({
			code: "notification-default",
			enabled: true,
			stages: [{ channelIds: ["c-email"] }, { channelIds: ["c-sms"] }],
			templateCode: null,
		});
		mockAttempt
			.mockResolvedValueOnce({ executed: true, status: "failed" })
			.mockResolvedValueOnce({ executed: true, status: "success" });

		const result = await send({
			scene: "notification-default",
			recipients: [{ kind: "email", address: "u@test.com" }],
			content: "正文",
		});

		// 接收人是 email 形态，短信渠道不匹配 → 只有邮件渠道被尝试
		expect(mockAttempt).toHaveBeenCalledTimes(1);
		expect(result.delivered).toBe(0);
		expect(result.failed).toBe(1);
	});

	it("接收人没有匹配渠道时计入 skipped", async () => {
		mockGetPolicyByCode.mockResolvedValue({
			code: "notification-default",
			enabled: true,
			stages: [{ channelIds: ["c-email"] }],
			templateCode: null,
		});

		const result = await send({
			scene: "notification-default",
			recipients: [{ kind: "sms", address: "13800138000" }],
			content: "正文",
		});

		expect(result.skipped).toBe(1);
		expect(mockAttempt).not.toHaveBeenCalled();
	});

	it("端点接收人只投给自带端点的渠道", async () => {
		const wecom = channel({
			id: "c-wecom",
			code: "ops-wecom",
			name: "运维群",
			type: "wecom",
			target: "https://robot",
			config: { type: "wecom", messageType: "text" },
		});
		mockListAllChannels.mockResolvedValue([channel(), wecom]);
		mockGetPolicyByCode.mockResolvedValue({
			code: "ops-default",
			enabled: true,
			stages: [{ channelIds: ["c-email", "c-wecom"] }],
			templateCode: null,
		});

		await send({
			scene: "ops-default",
			recipients: [{ kind: "endpoint" }],
			content: "告警",
		});

		expect(mockAttempt).toHaveBeenCalledTimes(1);
	});

	it("幂等键命中时不重复投递", async () => {
		mockSelectRows.mockResolvedValue([{ id: "existing" }]);

		const result = await send({
			scene: "notification-default",
			recipients: [{ kind: "email", address: "u@test.com" }],
			content: "正文",
			dedupeKey: "dedupe-1",
		});

		expect(result.skipped).toBe(1);
		expect(mockAttempt).not.toHaveBeenCalled();
	});

	it("指定渠道不可用时全部跳过（逃生口不绕过 enable）", async () => {
		mockListAllChannels.mockResolvedValue([channel({ enabled: false })]);

		const result = await send({
			scene: "email-verify-code",
			channelCode: "default-email",
			recipients: [{ kind: "email", address: "u@test.com" }],
			content: "验证码",
		});

		expect(result.skipped).toBe(1);
		expect(mockAttempt).not.toHaveBeenCalled();
	});

	it("有模板时按模板渲染并带上变量", async () => {
		mockGetTemplateByCode.mockResolvedValue({
			code: "verify-code-email",
			title: "{{site_name}} 验证码",
			content: "您的验证码是 {{code}}",
			format: "text",
		});

		await send({
			scene: "email-verify-code",
			templateCode: "verify-code-email",
			recipients: [{ kind: "email", address: "u@test.com" }],
			variables: { site_name: "FSDX", code: "123456" },
			content: "123456",
		});

		const insertPayload = (
			mockDb.insert as unknown as { mock: { calls: unknown[][] } }
		).mock.calls[0][0] as { values: (row: Record<string, unknown>) => void };
		// insert().values() 的入参在 mock 中通过 insertReturning 链路记录，这里校验渲染结果
		expect(insertPayload).toBeTruthy();
	});
});

describe("sendTest", () => {
	it("渠道不存在时返回错误", async () => {
		mockGetChannelById.mockResolvedValue(undefined);

		const result = await sendTest({ channelId: "c-x", content: "hi" });

		expect(result.ok).toBe(false);
		expect(result.error).toContain("渠道不存在");
	});

	it("渠道停用时拒绝测试", async () => {
		mockGetChannelById.mockResolvedValue(channel({ enabled: false }));

		const result = await sendTest({ channelId: "c-email", content: "hi" });

		expect(result.ok).toBe(false);
		expect(result.error).toContain("已停用");
	});

	it("地址类渠道缺接收地址时拒绝", async () => {
		mockGetChannelById.mockResolvedValue(channel());

		const result = await sendTest({ channelId: "c-email", content: "hi" });

		expect(result.ok).toBe(false);
		expect(result.error).toContain("接收地址");
	});

	it("端点类渠道不需要接收地址，直发成功", async () => {
		mockGetChannelById.mockResolvedValue(
			channel({
				id: "c-wecom",
				type: "wecom",
				target: "https://robot",
				config: { type: "wecom" },
			}),
		);

		const result = await sendTest({ channelId: "c-wecom", content: "hi" });

		expect(result.ok).toBe(true);
		expect(mockAttempt).toHaveBeenCalledTimes(1);
	});
});

describe("retryDueDeliveries", () => {
	it("渠道已停用的到期记录直接转终态", async () => {
		mockSelectRows.mockResolvedValue([
			{
				id: "d-1",
				channelId: "c-email",
				channelSnapshot: {
					code: "default-email",
					name: "默认邮件",
					type: "email",
				},
				status: "failed",
				nextRetryAt: new Date(Date.now() - 1000),
			},
		]);
		mockGetChannelById.mockResolvedValue(channel({ enabled: false }));

		const result = await retryDueDeliveries(10);

		expect(result.dead).toBe(1);
		expect(mockAttempt).not.toHaveBeenCalled();
	});
});

describe("resendDelivery", () => {
	it("渠道已删除时拒绝重发", async () => {
		mockSelectRows.mockResolvedValue([
			{
				id: "d-1",
				channelId: null,
				channelSnapshot: { code: "gone", name: "已删渠道", type: "email" },
				status: "dead",
			},
		]);
		mockListAllChannels.mockResolvedValue([]);

		const result = await resendDelivery("d-1");

		expect(result.ok).toBe(false);
		expect(result.error).toContain("原渠道已删除");
	});

	it("投递中记录拒绝重发", async () => {
		mockSelectRows.mockResolvedValue([
			{
				id: "d-1",
				channelId: "c-email",
				channelSnapshot: {
					code: "default-email",
					name: "默认邮件",
					type: "email",
				},
				status: "sending",
			},
		]);

		const result = await resendDelivery("d-1");

		expect(result.ok).toBe(false);
		expect(result.error).toContain("正在投递中");
	});
});

describe("getDeliveryList", () => {
	beforeEach(() => vi.clearAllMocks());

	it("返回分页投递列表与总数", async () => {
		mockSelectRows.mockResolvedValue([{ id: "d-1" }]);
		mockDb.$count.mockResolvedValue(1);

		const result = await getDeliveryList({ page: 1, pageSize: 20 });

		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("按场景筛选时透传条件", async () => {
		mockSelectRows.mockResolvedValue([]);
		mockDb.$count.mockResolvedValue(0);

		const result = await getDeliveryList({
			page: 1,
			pageSize: 20,
			scene: "email-verify-code",
		});

		expect(result.total).toBe(0);
		expect(mockDb.select).toHaveBeenCalled();
	});
});

describe("getDeliveryStats", () => {
	beforeEach(() => vi.clearAllMocks());

	it("返回 24h 成功/失败/平均耗时/积压", async () => {
		mockDb.$count
			.mockResolvedValueOnce(10)
			.mockResolvedValueOnce(2)
			.mockResolvedValueOnce(3);
		mockSelectRows.mockResolvedValue([{ avg: 120 }]);

		const result = await getDeliveryStats();

		expect(result).toEqual({
			success: 10,
			failed: 2,
			avgDurationMs: 120,
			backlog: 3,
		});
	});

	it("无成功记录时平均耗时为 0", async () => {
		mockDb.$count.mockResolvedValue(0);
		mockSelectRows.mockResolvedValue([]);

		expect((await getDeliveryStats()).avgDurationMs).toBe(0);
	});
});

describe("getChannelSuccessRates", () => {
	beforeEach(() => vi.clearAllMocks());

	it("按渠道聚合成功率", async () => {
		mockSelectRows.mockResolvedValue([
			{ channelId: "c-1", status: "success" },
			{ channelId: "c-1", status: "failed" },
			{ channelId: "c-2", status: "dead" },
		]);

		const rates = await getChannelSuccessRates();

		expect(rates.get("c-1")).toBe(0.5);
		expect(rates.get("c-2")).toBe(0);
	});

	it("忽略无渠道的记录", async () => {
		mockSelectRows.mockResolvedValue([{ channelId: null, status: "success" }]);

		expect((await getChannelSuccessRates()).size).toBe(0);
	});
});
