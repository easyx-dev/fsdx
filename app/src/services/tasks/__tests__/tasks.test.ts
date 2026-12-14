/**
 * 定时任务注册测试：验证注册配置正确且 handler 逻辑真实执行
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockRegisterTask } = vi.hoisted(() => ({ mockRegisterTask: vi.fn() }));
vi.mock("#/shared-services/scheduler", () => ({
	registerTask: mockRegisterTask,
}));

const { mockCleanExpiredFiles, mockCleanExpiredLogs } = vi.hoisted(() => ({
	mockCleanExpiredFiles: vi.fn(),
	mockCleanExpiredLogs: vi.fn(),
}));

vi.mock("#/services/file/file.server", () => ({
	cleanExpiredFiles: mockCleanExpiredFiles,
}));

vi.mock("#/services/logs/logs-cleanup.server", () => ({
	cleanExpiredLogs: mockCleanExpiredLogs,
}));

const { mockRetryDueDeliveries, mockCleanupDeliveries } = vi.hoisted(() => ({
	mockRetryDueDeliveries: vi.fn(),
	mockCleanupDeliveries: vi.fn(),
}));
vi.mock("#/services/push/push.server", () => ({
	retryDueDeliveries: mockRetryDueDeliveries,
	push: vi.fn(),
}));
vi.mock("#/services/push/push-dispatch.server", () => ({
	cleanupDeliveries: mockCleanupDeliveries,
}));

const { mockCleanExpiredCaptchaCodes } = vi.hoisted(() => ({
	mockCleanExpiredCaptchaCodes: vi.fn(),
}));
vi.mock("#/services/captcha/captcha.server", () => ({
	cleanExpiredCaptchaCodes: mockCleanExpiredCaptchaCodes,
}));

const { mockSampleSystemMetric, mockCleanupSystemMetrics } = vi.hoisted(() => ({
	mockSampleSystemMetric: vi.fn(),
	mockCleanupSystemMetrics: vi.fn(),
}));
vi.mock("#/services/system-metric/system-metric.server", () => ({
	sampleSystemMetric: mockSampleSystemMetric,
	cleanupSystemMetrics: mockCleanupSystemMetrics,
}));

const { mockRetryDueExternalCalls, mockCleanupExternalCalls } = vi.hoisted(
	() => ({
		mockRetryDueExternalCalls: vi.fn(),
		mockCleanupExternalCalls: vi.fn(),
	}),
);
vi.mock("#/shared-services/external-observability", () => ({
	retryDueExternalCalls: mockRetryDueExternalCalls,
	cleanupExternalCalls: mockCleanupExternalCalls,
}));

const { mockLoggerInfo } = vi.hoisted(() => ({ mockLoggerInfo: vi.fn() }));
vi.mock("#/shared-services/logger", () => ({
	logger: {
		error: vi.fn(),
		info: mockLoggerInfo,
		warn: vi.fn(),
		debug: vi.fn(),
	},
}));

import {
	registerAllTasks,
	registerTaskGroup,
} from "#/services/tasks/tasks.server";
import { logger } from "#/shared-services/logger";

describe("registerAllTasks", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("注册全部定时任务且配置正确", () => {
		registerAllTasks();
		expect(mockRegisterTask).toHaveBeenCalledTimes(9);
		const calls = mockRegisterTask.mock.calls;
		expect(calls[0][0].name).toBe("系统监控指标采样");
		expect(calls[0][0].cronExpression).toBe("* * * * *");
		expect(calls[0][0].runOnInit).toBe(true);
		expect(calls[1][0].name).toBe("清理过期临时文件");
		expect(calls[1][0].cronExpression).toBe("0 * * * *");
		expect(calls[2][0].name).toBe("清理过期验证码");
		expect(calls[2][0].cronExpression).toBe("15 * * * *");
		expect(calls[3][0].name).toBe("清理过期日志文件");
		expect(calls[3][0].cronExpression).toBe("0 3 * * *");
		expect(calls[4][0].name).toBe("清理过期系统监控数据");
		expect(calls[4][0].cronExpression).toBe("0 4 * * *");
		expect(calls[5][0].name).toBe("重试到期推送投递");
		expect(calls[5][0].cronExpression).toBe("*/2 * * * *");
		expect(calls[6][0].name).toBe("重试到期外部调用");
		expect(calls[6][0].cronExpression).toBe("*/2 * * * *");
		expect(calls[7][0].name).toBe("清理过期外部调用记录");
		expect(calls[7][0].cronExpression).toBe("45 4 * * *");
		expect(calls[8][0].name).toBe("清理过期推送投递记录");
		expect(calls[8][0].cronExpression).toBe("30 4 * * *");
	});

	it("系统监控采样任务 handler 调用采样函数", async () => {
		registerAllTasks();
		await mockRegisterTask.mock.calls[0][0].handler();
		expect(mockSampleSystemMetric).toHaveBeenCalledTimes(1);
	});

	it("清理到过期文件时记录清理日志", async () => {
		mockCleanExpiredFiles.mockResolvedValue(3);
		mockCleanExpiredLogs.mockResolvedValue(0);
		registerAllTasks();
		await mockRegisterTask.mock.calls[1][0].handler();
		expect(mockCleanExpiredFiles).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).toHaveBeenCalledWith(
			{ count: 3 },
			"已清理过期临时文件",
		);
	});

	it("没有过期文件时不记录清理日志", async () => {
		mockCleanExpiredFiles.mockResolvedValue(0);
		registerAllTasks();
		await mockRegisterTask.mock.calls[1][0].handler();
		expect(mockCleanExpiredFiles).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).not.toHaveBeenCalled();
	});

	it("过期验证码清理任务 handler 正常执行", async () => {
		mockCleanExpiredCaptchaCodes.mockResolvedValue(4);
		registerAllTasks();
		await mockRegisterTask.mock.calls[2][0].handler();
		expect(mockCleanExpiredCaptchaCodes).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).toHaveBeenCalledWith(
			{ count: 4 },
			"已清理过期验证码",
		);
	});

	it("无过期验证码时不记录清理日志", async () => {
		mockCleanExpiredCaptchaCodes.mockResolvedValue(0);
		registerAllTasks();
		await mockRegisterTask.mock.calls[2][0].handler();
		expect(mockCleanExpiredCaptchaCodes).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).not.toHaveBeenCalled();
	});

	it("过期日志清理任务 handler 正常执行", async () => {
		mockCleanExpiredFiles.mockResolvedValue(0);
		mockCleanExpiredLogs.mockResolvedValue(2);
		registerAllTasks();
		await mockRegisterTask.mock.calls[3][0].handler();
		expect(mockCleanExpiredLogs).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).toHaveBeenCalledWith(
			{ count: 2 },
			"已清理过期日志文件",
		);
	});

	it("过期系统监控数据清理任务 handler 正常执行", async () => {
		mockCleanupSystemMetrics.mockReturnValue(5);
		registerAllTasks();
		await mockRegisterTask.mock.calls[4][0].handler();
		expect(mockCleanupSystemMetrics).toHaveBeenCalledWith(7);
		expect(mockLoggerInfo).toHaveBeenCalledWith(
			{ count: 5 },
			"已清理过期系统监控数据",
		);
	});

	it("推送投递重试任务按批量上限重试", async () => {
		mockRetryDueDeliveries.mockResolvedValue({
			processed: 2,
			succeeded: 1,
			dead: 0,
		});
		registerAllTasks();
		await mockRegisterTask.mock.calls[5][0].handler();
		expect(mockRetryDueDeliveries).toHaveBeenCalledWith(50);
	});

	it("推送投递清理任务清理终态记录", async () => {
		mockCleanupDeliveries.mockResolvedValue(3);
		registerAllTasks();
		await mockRegisterTask.mock.calls[8][0].handler();
		expect(mockCleanupDeliveries).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).toHaveBeenCalledWith(
			{ count: 3 },
			"已清理过期推送投递记录",
		);
	});

	it("外部调用重试任务按批量上限重试", async () => {
		mockRetryDueExternalCalls.mockResolvedValue({
			processed: 2,
			succeeded: 1,
			failed: 1,
		});
		registerAllTasks();
		await mockRegisterTask.mock.calls[6][0].handler();
		expect(mockRetryDueExternalCalls).toHaveBeenCalledWith(50);
	});

	it("外部调用清理任务按保留期清理并记录日志", async () => {
		mockCleanupExternalCalls.mockResolvedValue({ calls: 8, traces: 3 });
		registerAllTasks();
		await mockRegisterTask.mock.calls[7][0].handler();
		expect(mockCleanupExternalCalls).toHaveBeenCalledTimes(1);
		expect(mockLoggerInfo).toHaveBeenCalledWith(
			{ calls: 8, traces: 3, retentionDays: 90 },
			"已清理过期外部调用记录",
		);
	});
});

describe("registerTaskGroup", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("注册的任务组在 registerAllTasks 时被调用一次", () => {
		const register = vi.fn();

		registerTaskGroup("test-group-a", register);
		registerAllTasks();

		expect(register).toHaveBeenCalledTimes(1);
	});

	it("同名任务组重复注册时忽略后续注册（幂等）", () => {
		const first = vi.fn();
		const second = vi.fn();

		registerTaskGroup("test-group-b", first);
		registerTaskGroup("test-group-b", second);
		registerAllTasks();

		expect(first).toHaveBeenCalledTimes(1);
		expect(second).not.toHaveBeenCalled();
	});

	it("不同名任务组各自注册且按注册先后顺序执行", () => {
		const order: string[] = [];

		registerTaskGroup("test-group-c1", () => order.push("c1"));
		registerTaskGroup("test-group-c2", () => order.push("c2"));
		registerAllTasks();

		expect(order).toEqual(["c1", "c2"]);
	});

	it("任务组注册抛错只记日志，不影响内置任务注册", () => {
		registerTaskGroup("test-group-d", () => {
			throw new Error("业务任务注册失败");
		});

		expect(() => registerAllTasks()).not.toThrow();

		expect(logger.error).toHaveBeenCalledWith(
			expect.objectContaining({ group: "test-group-d" }),
			"业务定时任务注册失败",
		);
		expect(
			mockRegisterTask.mock.calls.some(
				(call) => call[0].name === "系统监控指标采样",
			),
		).toBe(true);
	});

	it("重复调用 registerAllTasks 会再次执行任务组（由 cron 注册本身幂等兜底）", () => {
		const register = vi.fn();

		registerTaskGroup("test-group-e", register);
		registerAllTasks();
		registerAllTasks();

		expect(register).toHaveBeenCalledTimes(2);
	});
});
