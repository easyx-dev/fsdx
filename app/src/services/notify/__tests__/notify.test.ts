/**
 * 编排层测试：用户通知（站内信必达 + 邮箱外发）与运维通知（静默、防递归、永不抛错）
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockWriteInbox,
	mockWriteInboxBatch,
	mockGetAdminUser,
	mockGetClientUser,
	mockPushSend,
	mockGetConfig,
	mockListAdminRecipients,
	mockMetricsInc,
	mockNotifyOpsMetric,
} = vi.hoisted(() => ({
	mockWriteInbox: vi.fn().mockResolvedValue("msg-1"),
	mockWriteInboxBatch: vi.fn().mockResolvedValue(2),
	mockGetAdminUser: vi.fn(),
	mockGetClientUser: vi.fn(),
	mockPushSend: vi.fn(),
	mockGetConfig: vi.fn().mockResolvedValue(""),
	mockListAdminRecipients: vi.fn().mockResolvedValue([]),
	mockMetricsInc: vi.fn(),
	mockNotifyOpsMetric: vi.fn(),
}));

vi.mock("#/services/message/message.server", () => ({
	writeInbox: mockWriteInbox,
	writeInboxBatch: mockWriteInboxBatch,
}));
vi.mock("#/services/admin-user/admin-user.server", () => ({
	getAdminUser: mockGetAdminUser,
	listAdminRecipientsByPermission: mockListAdminRecipients,
}));
vi.mock("#/services/client-user/client-user.server", () => ({
	getClientUser: mockGetClientUser,
}));
vi.mock("#/services/push/push.server", () => ({ send: mockPushSend }));
vi.mock("#/services/push/push-config.server", () => ({
	getPolicyByCode: vi.fn().mockResolvedValue({ silenceWindowSeconds: 300 }),
}));
vi.mock("#/shared-services/config/config.server", () => ({
	getConfig: mockGetConfig,
}));
vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));
vi.mock("#/shared-services/metrics", () => ({
	notifyOpsTotal: { inc: mockNotifyOpsMetric },
	pushDeliveryTotal: { inc: mockMetricsInc },
}));

import {
	deliverNotification,
	deliverNotificationMany,
	notify,
	notifyMany,
} from "#/services/notify/notify.server";
import {
	notifyOps,
	resetOpsSilenceWindows,
} from "#/services/notify/notify-ops.server";
import { logger } from "#/shared-services/logger";

beforeEach(() => {
	vi.clearAllMocks();
	resetOpsSilenceWindows();
	mockWriteInbox.mockResolvedValue("msg-1");
	mockWriteInboxBatch.mockResolvedValue(2);
	mockPushSend.mockResolvedValue({
		delivered: 1,
		failed: 0,
		recipientsFailed: 0,
		skipped: 0,
	});
	mockGetConfig.mockResolvedValue("");
	mockListAdminRecipients.mockResolvedValue([]);
});

describe("notify", () => {
	it("先写站内信，再按用户档案邮箱外发", async () => {
		mockGetClientUser.mockResolvedValue({ email: "client@test.com" });

		const result = await notify({
			user: { type: "client", id: "u-1" },
			title: "通知",
			content: "正文",
		});

		expect(mockWriteInbox).toHaveBeenCalledWith(
			expect.objectContaining({ category: "notification" }),
		);
		expect(mockPushSend).toHaveBeenCalledWith(
			expect.objectContaining({
				scene: "notification-default",
				recipients: [{ kind: "email", address: "client@test.com" }],
			}),
		);
		expect(result).toEqual({
			inboxId: "msg-1",
			delivered: 1,
			failed: 0,
			skipped: 0,
		});
	});

	it("用户没有邮箱时仍写站内信，外发跳过", async () => {
		mockGetAdminUser.mockResolvedValue({ email: "" });

		const result = await notify({
			user: { type: "admin", id: "a-1" },
			title: "通知",
		});

		expect(mockWriteInbox).toHaveBeenCalled();
		expect(mockPushSend).not.toHaveBeenCalled();
		expect(result.skipped).toBe(1);
	});

	it("可指定场景与类别", async () => {
		mockGetClientUser.mockResolvedValue({ email: "c@test.com" });

		await notify({
			user: { type: "client", id: "u-1" },
			title: "验证码",
			category: "system",
			scene: "email-verify-code",
		});

		expect(mockWriteInbox).toHaveBeenCalledWith(
			expect.objectContaining({ category: "system" }),
		);
		expect(mockPushSend).toHaveBeenCalledWith(
			expect.objectContaining({ scene: "email-verify-code" }),
		);
	});
});

describe("deliverNotification", () => {
	it("只做外发，不写站内信（站内信由调用方在业务事务内写入）", async () => {
		mockGetClientUser.mockResolvedValue({ email: "client@test.com" });

		const result = await deliverNotification({
			user: { type: "client", id: "u-1" },
			title: "宿主待办",
			scene: "host:task-assigned",
		});

		expect(mockWriteInbox).not.toHaveBeenCalled();
		expect(mockWriteInboxBatch).not.toHaveBeenCalled();
		expect(mockPushSend).toHaveBeenCalledWith(
			expect.objectContaining({
				scene: "host:task-assigned",
				recipients: [{ kind: "email", address: "client@test.com" }],
			}),
		);
		expect(result).toEqual({ delivered: 1, failed: 0, skipped: 0 });
	});

	it("用户没有邮箱时直接跳过外发", async () => {
		mockGetAdminUser.mockResolvedValue({ email: "" });

		const result = await deliverNotification({
			user: { type: "admin", id: "a-1" },
			title: "宿主待办",
		});

		expect(mockPushSend).not.toHaveBeenCalled();
		expect(result).toEqual({ delivered: 0, failed: 0, skipped: 1 });
	});
});

describe("deliverNotificationMany", () => {
	it("批量只外发：一次策略解析、一个批次", async () => {
		mockGetClientUser.mockResolvedValue({ email: "c@test.com" });
		mockPushSend.mockResolvedValue({
			delivered: 2,
			failed: 0,
			recipientsFailed: 0,
			skipped: 0,
		});

		const result = await deliverNotificationMany({
			users: [
				{ type: "client", id: "u-1" },
				{ type: "client", id: "u-2" },
			],
			title: "宿主待办",
		});

		expect(mockWriteInboxBatch).not.toHaveBeenCalled();
		expect(mockPushSend).toHaveBeenCalledTimes(1);
		expect(result).toEqual({ delivered: 2, failed: 0, skipped: 0 });
	});

	it("全部接收人都没有邮箱时不发起外发", async () => {
		mockGetClientUser.mockResolvedValue({ email: null });

		const result = await deliverNotificationMany({
			users: [{ type: "client", id: "u-1" }],
			title: "宿主待办",
		});

		expect(mockPushSend).not.toHaveBeenCalled();
		expect(result).toEqual({ delivered: 0, failed: 0, skipped: 1 });
	});
});

describe("notifyMany", () => {
	it("批量写站内信并共用一次外发", async () => {
		mockGetClientUser.mockResolvedValue({ email: "c@test.com" });
		mockPushSend.mockResolvedValue({
			delivered: 2,
			failed: 0,
			recipientsFailed: 0,
			skipped: 0,
		});

		const result = await notifyMany({
			users: [
				{ type: "client", id: "u-1" },
				{ type: "client", id: "u-2" },
			],
			title: "批量通知",
			content: "正文",
		});

		expect(mockWriteInboxBatch).toHaveBeenCalledTimes(1);
		expect(mockPushSend).toHaveBeenCalledTimes(1);
		const sent = mockPushSend.mock.calls[0][0] as {
			recipients: unknown[];
		};
		expect(sent.recipients).toHaveLength(2);
		expect(result.inbox).toBe(2);
	});

	it("所有用户都没有邮箱时不外发", async () => {
		mockGetClientUser.mockResolvedValue({ email: "" });

		const result = await notifyMany({
			users: [{ type: "client", id: "u-1" }],
			title: "批量通知",
		});

		expect(mockPushSend).not.toHaveBeenCalled();
		expect(result.skipped).toBe(1);
	});
});

describe("notifyOps", () => {
	it("静默窗口内只投递首条，后续被抑制并计数", async () => {
		await notifyOps({ eventKey: "sfn.error", title: "异常", content: "1" });
		await notifyOps({ eventKey: "sfn.error", title: "异常", content: "2" });

		expect(mockPushSend).toHaveBeenCalledTimes(1);
		expect(mockNotifyOpsMetric).toHaveBeenCalledWith(
			expect.objectContaining({ result: "suppressed" }),
		);
	});

	it("恒带一条端点接收人（策略里配了群机器人即可收到）", async () => {
		mockListAdminRecipients.mockResolvedValue([
			{ id: "a-1", email: "ops@test.com" },
		]);
		mockGetConfig.mockResolvedValue("ops1@test.com, ops2@test.com");

		await notifyOps({
			eventKey: "task.failed",
			title: "任务失败",
			content: "x",
		});

		const sent = mockPushSend.mock.calls[0][0] as {
			recipients: { kind: string }[];
			scene: string;
			eventKey: string;
		};
		expect(sent.scene).toBe("ops-default");
		expect(sent.eventKey).toBe("task.failed");
		expect(sent.recipients.filter((r) => r.kind === "endpoint")).toHaveLength(
			1,
		);
		expect(sent.recipients.filter((r) => r.kind === "email")).toHaveLength(2);
	});

	it("站内信兜底发给持有 push:ops 的管理员", async () => {
		mockListAdminRecipients.mockResolvedValue([
			{ id: "a-1", email: "ops@test.com" },
		]);

		await notifyOps({ eventKey: "sfn.error", title: "异常", content: "x" });

		expect(mockWriteInbox).toHaveBeenCalledWith(
			expect.objectContaining({
				user: { type: "admin", id: "a-1" },
				category: "ops",
			}),
		);
	});

	it("投递失败（delivered=0）只记日志与指标，不递归", async () => {
		mockPushSend.mockResolvedValue({
			delivered: 0,
			failed: 1,
			recipientsFailed: 1,
			skipped: 0,
		});

		await notifyOps({
			eventKey: "push.channel.failed",
			title: "渠道失败",
			content: "x",
		});

		expect(mockNotifyOpsMetric).toHaveBeenCalledWith(
			expect.objectContaining({ result: "failed" }),
		);
		expect(logger.error).toHaveBeenCalled();
		// 不产生新的推送调用（防递归）
		expect(mockPushSend).toHaveBeenCalledTimes(1);
	});

	it("内部异常被吞掉，不向调用方抛出", async () => {
		mockPushSend.mockRejectedValue(new Error("boom"));

		await expect(
			notifyOps({ eventKey: "sfn.error", title: "异常", content: "x" }),
		).resolves.toBeUndefined();
	});
});
