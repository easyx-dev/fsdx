/**
 * 定时任务调度器测试：注册、停止、防重复、runOnInit 等
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockLogger, mockCronStop, capturedOnTicks } = vi.hoisted(() => ({
	mockLogger: {
		error: vi.fn(),
		info: vi.fn(),
		warn: vi.fn(),
		debug: vi.fn(),
		trace: vi.fn(),
		fatal: vi.fn(),
	},
	mockCronStop: vi.fn(),
	capturedOnTicks: [] as Array<() => void>,
}));

vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));

vi.mock("cron", () => ({
	CronJob: {
		from: vi.fn((opts: { onTick: () => void }) => {
			capturedOnTicks.push(opts.onTick);
			return { stop: mockCronStop };
		}),
	},
	CronTime: {
		validateCronExpression: vi.fn((expr: string) => ({
			valid: expr.trim().split(/\s+/).length >= 5 && expr !== "invalid",
			error: expr === "invalid" ? new Error("校验失败") : undefined,
		})),
	},
}));

import { CronJob } from "cron";
import {
	getTaskNames,
	registerTask,
	setTaskErrorHandler,
	stopAllTasks,
	stopTask,
} from "../index";

describe("registerTask", () => {
	const mockCronFrom = vi.mocked(CronJob.from);

	beforeEach(() => {
		vi.clearAllMocks();
		capturedOnTicks.length = 0;
		stopAllTasks();
	});

	afterEach(() => {
		stopAllTasks();
	});

	it("注册成功后将任务加入 getTaskNames", () => {
		registerTask({
			name: "test-task",
			cronExpression: "0 * * * *",
			handler: async () => {},
		});
		expect(getTaskNames()).toContain("test-task");
		expect(mockCronFrom).toHaveBeenCalled();
	});

	it("无效 cron 表达式不注册", () => {
		registerTask({
			name: "bad-task",
			cronExpression: "invalid",
			handler: async () => {},
		});
		expect(getTaskNames()).not.toContain("bad-task");
		expect(mockCronFrom).not.toHaveBeenCalled();
	});

	it("重复注册同名任务跳过", () => {
		const handler = vi.fn();
		registerTask({
			name: "dup-task",
			cronExpression: "0 * * * *",
			handler,
		});
		registerTask({
			name: "dup-task",
			cronExpression: "0 * * * *",
			handler,
		});
		expect(mockCronFrom).toHaveBeenCalledTimes(1);
	});

	it("默认使用 Asia/Shanghai 时区", () => {
		registerTask({
			name: "tz-default",
			cronExpression: "0 3 * * *",
			handler: async () => {},
		});
		expect(mockCronFrom).toHaveBeenCalledWith(
			expect.objectContaining({ timeZone: "Asia/Shanghai" }),
		);
	});

	it("自定义 timeZone 时透传给 CronJob", () => {
		registerTask({
			name: "tz-custom",
			cronExpression: "0 3 * * *",
			handler: async () => {},
			timeZone: "UTC",
		});
		expect(mockCronFrom).toHaveBeenCalledWith(
			expect.objectContaining({ timeZone: "UTC" }),
		);
	});

	it("runOnInit 时模拟 CronJob 立即执行 handler", async () => {
		const handler = vi.fn().mockResolvedValue(undefined);
		registerTask({
			name: "init-task",
			cronExpression: "0 * * * *",
			handler,
			runOnInit: true,
		});
		// runOnInit 标志透传给 CronJob
		expect(mockCronFrom).toHaveBeenCalledWith(
			expect.objectContaining({ runOnInit: true, name: "init-task" }),
		);
		// 模拟 CronJob 在 runOnInit 时调用 onTick
		capturedOnTicks[0]();
		await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1));
		await vi.waitFor(() =>
			expect(mockLogger.debug).toHaveBeenCalledWith(
				expect.anything(),
				"定时任务执行完成",
			),
		);
		// 正常 tick 不写 info，避免高频任务刷屏
		expect(mockLogger.info).not.toHaveBeenCalledWith(
			expect.anything(),
			"定时任务执行完成",
		);
	});

	it("handler 异常被捕获并记录错误日志，不影响注册", async () => {
		const handler = vi.fn().mockRejectedValue(new Error("失败"));
		registerTask({
			name: "error-task",
			cronExpression: "0 * * * *",
			handler,
		});
		expect(getTaskNames()).toContain("error-task");
		// 模拟 CronJob 触发 onTick，handler 抛错被 catch
		capturedOnTicks[0]();
		await vi.waitFor(() =>
			expect(mockLogger.error).toHaveBeenCalledWith(
				expect.anything(),
				"定时任务执行失败",
			),
		);
		expect(getTaskNames()).toContain("error-task");
	});
});

describe("stopTask", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		stopAllTasks();
	});

	afterEach(() => {
		stopAllTasks();
	});

	it("停止已注册任务", () => {
		registerTask({
			name: "stop-me",
			cronExpression: "0 * * * *",
			handler: async () => {},
		});
		stopTask("stop-me");
		expect(getTaskNames()).not.toContain("stop-me");
		expect(mockCronStop).toHaveBeenCalled();
	});

	it("停止不存在的任务不抛异常", () => {
		expect(() => stopTask("不存在")).not.toThrow();
	});
});

describe("stopAllTasks", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		stopAllTasks();
	});

	afterEach(() => {
		stopAllTasks();
	});

	it("停止所有任务并清空", () => {
		registerTask({
			name: "task-a",
			cronExpression: "0 * * * *",
			handler: async () => {},
		});
		registerTask({
			name: "task-b",
			cronExpression: "0 * * * *",
			handler: async () => {},
		});
		stopAllTasks();
		expect(getTaskNames()).toEqual([]);
	});
});

describe("setTaskErrorHandler", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		capturedOnTicks.length = 0;
		stopAllTasks();
		// 每个用例自带回调，避免残留到后续用例
		setTaskErrorHandler(() => {});
	});

	afterEach(() => {
		setTaskErrorHandler(() => {});
		stopAllTasks();
	});

	it("任务失败时回调收到任务名、错误文案与耗时", async () => {
		const onTaskError = vi.fn();
		setTaskErrorHandler(onTaskError);
		registerTask({
			name: "failing-task",
			cronExpression: "0 * * * *",
			handler: async () => {
				throw new Error("数据库连接超时");
			},
		});

		capturedOnTicks[0]();

		await vi.waitFor(() => expect(onTaskError).toHaveBeenCalledTimes(1));
		expect(onTaskError).toHaveBeenCalledWith({
			taskName: "failing-task",
			error: "数据库连接超时",
			durationMs: expect.any(Number),
		});
	});

	it("任务成功时不触发回调", async () => {
		const onTaskError = vi.fn();
		setTaskErrorHandler(onTaskError);
		registerTask({
			name: "ok-task",
			cronExpression: "0 * * * *",
			handler: async () => {},
		});

		capturedOnTicks[0]();
		await vi.waitFor(() =>
			expect(mockLogger.debug).toHaveBeenCalledWith(
				expect.anything(),
				"定时任务执行完成",
			),
		);

		expect(onTaskError).not.toHaveBeenCalled();
	});

	it("重复注入时覆盖而非累积", async () => {
		const first = vi.fn();
		const second = vi.fn();
		setTaskErrorHandler(first);
		setTaskErrorHandler(second);
		registerTask({
			name: "replaced-task",
			cronExpression: "0 * * * *",
			handler: async () => {
				throw new Error("boom");
			},
		});

		capturedOnTicks[0]();

		await vi.waitFor(() => expect(second).toHaveBeenCalledTimes(1));
		expect(first).not.toHaveBeenCalled();
	});

	it("非 Error 抛出物也能转成错误文案", async () => {
		const onTaskError = vi.fn();
		setTaskErrorHandler(onTaskError);
		registerTask({
			name: "string-throw-task",
			cronExpression: "0 * * * *",
			handler: async () => {
				throw "字符串异常";
			},
		});

		capturedOnTicks[0]();

		await vi.waitFor(() =>
			expect(onTaskError).toHaveBeenCalledWith(
				expect.objectContaining({ error: "字符串异常" }),
			),
		);
	});

	it("回调自身抛错不影响调度器（不向外传播）", async () => {
		setTaskErrorHandler(() => {
			throw new Error("回调内部故障");
		});
		registerTask({
			name: "broken-callback-task",
			cronExpression: "0 * * * *",
			handler: async () => {
				throw new Error("业务失败");
			},
		});

		expect(() => capturedOnTicks[0]()).not.toThrow();

		// 错误日志照常落，调度器继续可用
		await vi.waitFor(() =>
			expect(mockLogger.error).toHaveBeenCalledWith(
				expect.anything(),
				"定时任务执行失败",
			),
		);
	});
});
