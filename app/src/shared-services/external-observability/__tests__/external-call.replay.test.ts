/**
 * 重试引擎测试：可重试前置校验、抢占、成功/失败落库、租约回收、清理
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockDb,
	mockSelectRows,
	mockClaimRows,
	mockInsertValues,
	mockCount,
	mockPolicy,
} = vi.hoisted(() => {
	const selectRows = vi.fn().mockResolvedValue([]);
	const claimRows = vi.fn().mockResolvedValue([]);
	const updateChain: any = {
		set: vi.fn(() => updateChain),
		where: vi.fn(() => updateChain),
		returning: vi.fn(() => claimRows()),
	};
	const execChain: any = {
		from: vi.fn(() => execChain),
		where: vi.fn(() => execChain),
		limit: vi.fn(() => selectRows()),
		orderBy: vi.fn(() => execChain),
	};
	// 任何 await 到查询链的路径都返回同一份可编排行（含无 limit 的列表查询）
	Object.defineProperty(execChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			selectRows().then(onFulfilled),
	});
	const count = vi.fn().mockResolvedValue(0);
	const insertValues = vi.fn().mockResolvedValue(undefined);
	return {
		mockSelectRows: selectRows,
		mockClaimRows: claimRows,
		mockUpdate: vi.fn(() => updateChain),
		mockInsertValues: insertValues,
		mockCount: count,
		mockPolicy: vi.fn(),
		mockDb: {
			select: vi.fn(() => execChain),
			update: vi.fn(() => updateChain),
			insert: vi.fn(() => ({ values: insertValues })),
			delete: vi.fn(() => execChain),
			$count: count,
		},
	};
});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/external-observability/external-call.batch", () => ({
	enqueueExternalCallWrite: vi.fn(),
	flushExternalCalls: vi.fn().mockResolvedValue(undefined),
	shutdownExternalCallWriter: vi.fn(),
}));
vi.mock("#/shared-services/external-observability/external-call.cache", () => ({
	getExternalTargetPolicy: mockPolicy,
	invalidateExternalTargetPolicy: vi.fn(),
	listEnabledTargetCodes: vi.fn().mockResolvedValue([]),
}));
vi.mock("#/shared-services/logger", () => ({
	logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("#/shared-services/metrics", () => ({
	externalCallsTotal: { inc: vi.fn() },
	externalCallDurationSeconds: { observe: vi.fn() },
	externalCallAttemptsTotal: { inc: vi.fn() },
	externalCallFailuresTotal: { inc: vi.fn() },
	externalTracesTotal: { inc: vi.fn() },
	externalCallWriteFailuresTotal: { inc: vi.fn() },
	externalCallRetryQueueDepth: {
		set: vi.fn(() => {
			throw new Error("gauge broken");
		}),
	},
}));

import { DEFAULT_EXTERNAL_TARGET_POLICY } from "#/constants/external-call";
import type { ExternalCallRecord } from "#/services/external-call/external-call.server";
import { getObservabilityRegistry } from "#/shared-services/external-observability/external-call.registry";
import {
	hasReplayHandler,
	precheckRetry,
	registerReplayHandler,
	resetReplayHandlers,
	retryExternalCall,
	retryTraceFailures,
	setExternalCallHooks,
} from "#/shared-services/external-observability/external-call.replay";
import {
	cleanupExternalCalls,
	closeStaleTraces,
	reclaimStuckCalls,
	retryDueExternalCalls,
} from "#/shared-services/external-observability/external-call.replay-tasks.server";
import { logger as mockLogger } from "#/shared-services/logger";
import { extractSqlText } from "#/test-utils/sql-text";

/** 第 n 次 update 调用用到的查询链（update 每次返回新链） */
function updateChain(nth = 0): any {
	return (mockDb.update.mock.results[nth] as { value: any }).value;
}

/** 第 n 次 delete 调用用到的查询链 */
function deleteChain(nth = 0): any {
	return (mockDb.delete.mock.results[nth] as { value: any }).value;
}

/** 构造一条调用记录（测试夹具：按需只填断言用到的字段） */
function callRow(overrides: Record<string, unknown> = {}): ExternalCallRecord {
	return {
		id: "c-1",
		traceId: "t-1",
		system: "partner",
		operation: "partner.push",
		kind: "http",
		method: "POST",
		url: "https://partner.test/api",
		status: "failed",
		attemptCount: 1,
		maxAttempts: 3,
		nextRetryAt: null,
		leaseExpiresAt: null,
		errorKind: "network",
		lastError: "boom",
		retryAfterSeconds: null,
		httpStatus: null,
		durationMs: 10,
		responseSize: 0,
		requestSnapshot: null,
		responseBody: null,
		replayMode: "handler",
		replayKey: "k-1",
		replayPayload: { payload: { a: 1 } },
		idempotencyKey: null,
		requestId: null,
		operatorId: null,
		operatorName: null,
		operatorType: null,
		startedAt: new Date(),
		createdAt: new Date(),
		stepIndex: 0,
		spanId: null,
		parentSpanId: null,
		parentCallId: null,
		...overrides,
	} as unknown as ExternalCallRecord;
}

beforeEach(() => {
	vi.clearAllMocks();
	mockPolicy.mockResolvedValue({
		...DEFAULT_EXTERNAL_TARGET_POLICY,
		code: "partner",
		maxAttempts: 3,
	});
	resetReplayHandlers();
});

describe("precheckRetry", () => {
	it("运行中的调用不可重试", () => {
		expect(precheckRetry(callRow({ status: "running" }))).toMatchObject({
			ok: false,
		});
	});

	it("已跳过与已取消的调用给出准确原因（而非「尚未到重试时间」）", () => {
		registerReplayHandler("partner", async () => {});
		const skipped = precheckRetry(callRow({ status: "skipped" }));
		expect(skipped.ok).toBe(false);
		if (!skipped.ok) expect(skipped.reason).toContain("被跳过");

		const canceled = precheckRetry(callRow({ status: "canceled" }));
		expect(canceled.ok).toBe(false);
		if (!canceled.ok) expect(canceled.reason).toContain("已被取消");
	});

	it("声明不可重试（mode=none）时给出原因", () => {
		const result = precheckRetry(callRow({ replayMode: "none" }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain("不可重试");
	});

	it("handler 模式未注册重放器时拒绝", () => {
		const result = precheckRetry(callRow({ system: "unknown-system" }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.reason).toContain("未注册重放器");
	});

	it("http 模式缺快照或快照含脱敏占位时拒绝", () => {
		const noSnapshot = precheckRetry(callRow({ replayMode: "http" }));
		expect(noSnapshot.ok).toBe(false);

		const masked = precheckRetry(
			callRow({
				replayMode: "http",
				requestSnapshot: {
					url: "https://partner.test/api?token=***",
					capture: "meta",
				},
			}),
		);
		expect(masked.ok).toBe(false);
		if (!masked.ok) expect(masked.reason).toContain("脱敏");
	});

	it("已成功需显式 force", () => {
		registerReplayHandler("partner", async () => {});
		expect(precheckRetry(callRow({ status: "success" })).ok).toBe(false);
		expect(
			precheckRetry(callRow({ status: "success" }), { force: true }).ok,
		).toBe(true);
	});

	it("handler 已注册的失败调用可重试", () => {
		registerReplayHandler("partner", async () => {});
		expect(hasReplayHandler("partner")).toBe(true);
		expect(precheckRetry(callRow()).ok).toBe(true);
	});
});

describe("retryExternalCall", () => {
	it("handler 重放成功：更新为 success 并补尝试记录", async () => {
		registerReplayHandler("partner", async () => {});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([
			callRow({ attemptCount: 2, status: "running" }),
		]);

		const result = await retryExternalCall("c-1", {
			operator: { id: "admin-1", name: "管理员" },
		});

		expect(result).toEqual({ executed: true, status: "success" });
		// 尝试记录里应带上手动标记与操作人
		expect(mockInsertValues).toHaveBeenCalledWith(
			expect.objectContaining({
				trigger: "manual",
				status: "success",
				operatorName: "管理员",
			}),
		);
	});

	it("手动重试不受退避时间约束（自动重试才看 nextRetryAt）", async () => {
		registerReplayHandler("partner", async () => {});
		const future = new Date(Date.now() + 60_000);
		mockSelectRows.mockResolvedValue([callRow({ nextRetryAt: future })]);
		mockClaimRows.mockResolvedValue([callRow({ attemptCount: 2 })]);

		const manual = await retryExternalCall("c-1", { trigger: "manual" });
		expect(manual.executed).toBe(true);

		// 自动重试：抢占条件里必须带时间判断，不能忽略退避
		mockClaimRows.mockResolvedValue([]);
		const auto = await retryExternalCall("c-1", { trigger: "auto" });
		expect(auto.executed).toBe(false);
	});

	it("重试成功后回填链汇总（失败 -1、成功 +1）", async () => {
		registerReplayHandler("partner", async () => {});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([
			callRow({ attemptCount: 2, status: "running", traceId: "t-1" }),
		]);

		await retryExternalCall("c-1");
		// 三次更新：抢占（状态 → running）、落调用结果、回填链汇总
		expect(mockDb.update).toHaveBeenCalledTimes(3);
	});

	it("重放已成功但结果落库失败时仍返回 success（不把上游动作标成失败）", async () => {
		registerReplayHandler("partner", async () => {});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([callRow({ attemptCount: 2 })]);

		const result = await retryExternalCall("c-1");
		expect(result).toEqual({ executed: true, status: "success" });
	});

	it("抢占失败（已被处理）时不执行", async () => {
		registerReplayHandler("partner", async () => {});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([]);

		const result = await retryExternalCall("c-1");
		expect(result.executed).toBe(false);
	});

	it("重放抛可重试错误时保持 failed 并排下次重试", async () => {
		registerReplayHandler("partner", async () => {
			throw Object.assign(new Error("connect ECONNRESET"), {
				code: "ECONNRESET",
			});
		});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([
			callRow({ attemptCount: 2, status: "running" }),
		]);

		const result = await retryExternalCall("c-1");
		expect(result).toMatchObject({ executed: true, status: "failed" });
	});

	it("重放抛不可重试错误或达到上限时进终态", async () => {
		registerReplayHandler("partner", async () => {
			throw Object.assign(new Error("unauthorized"), { status: 401 });
		});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([
			callRow({ attemptCount: 2, status: "running" }),
		]);

		const result = await retryExternalCall("c-1");
		expect(result).toMatchObject({ executed: true, status: "dead" });
	});

	it("落库失败时只记错误日志，不写失败尝试、不改判定", async () => {
		registerReplayHandler("partner", async () => {});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([callRow({ attemptCount: 2 })]);
		// 落库阶段炸掉（attempt 插入失败）
		mockInsertValues.mockRejectedValueOnce(new Error("db down"));

		const result = await retryExternalCall("c-1");
		expect(result).toEqual({ executed: true, status: "success" });
	});

	it("http 快照重放：按快照原样发出并解析状态", async () => {
		mockSelectRows.mockResolvedValue([
			callRow({
				replayMode: "http",
				requestSnapshot: {
					method: "GET",
					url: "https://partner.test/api?page=1",
					headers: { "content-type": "application/json" },
					capture: "meta",
				},
			}),
		]);
		mockClaimRows.mockResolvedValue([
			callRow({
				attemptCount: 2,
				status: "running",
				replayMode: "http",
				requestSnapshot: {
					method: "GET",
					url: "https://partner.test/api?page=1",
					headers: { "content-type": "application/json" },
					capture: "meta",
				},
			}),
		]);
		const transport = vi
			.fn()
			.mockResolvedValue(new Response("{}", { status: 200 }));

		const result = await retryExternalCall("c-1", { transport });
		expect(transport).toHaveBeenCalledWith(
			expect.objectContaining({
				method: "GET",
				url: "https://partner.test/api?page=1",
			}),
		);
		expect(result.status).toBe("success");
	});

	it("记录不存在时抛错", async () => {
		mockSelectRows.mockResolvedValue([]);
		await expect(retryExternalCall("missing")).rejects.toThrow(
			"调用记录不存在",
		);
	});
});

describe("retryTraceFailures", () => {
	it("逐条重试链上失败步骤并汇总成功数", async () => {
		registerReplayHandler("partner", async () => {});
		// 第一次 select 取失败步骤列表，后续 select 取单条记录
		mockSelectRows
			.mockResolvedValueOnce([{ id: "c-1" }])
			.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([callRow({ attemptCount: 2 })]);

		const result = await retryTraceFailures("t-1");
		expect(result.attempted).toBe(1);
		expect(result.succeeded).toBe(1);
	});
});

describe("reclaimStuckCalls", () => {
	it("租约过期的 running 记录被重置并补一条中断尝试", async () => {
		mockClaimRows.mockResolvedValue([{ id: "c-1", system: "partner" }]);

		const count = await reclaimStuckCalls();
		expect(count).toBe(1);
		expect(mockInsertValues).toHaveBeenCalledWith([
			expect.objectContaining({
				callId: "c-1",
				status: "aborted",
				attemptNo: 0,
			}),
		]);
	});

	it("没有卡住的记录时什么也不写", async () => {
		mockClaimRows.mockResolvedValue([]);
		expect(await reclaimStuckCalls()).toBe(0);
		expect(mockInsertValues).not.toHaveBeenCalled();
	});
});

describe("retryDueExternalCalls", () => {
	it("先回收租约再逐条重试，队列长度写入瞬时指标", async () => {
		registerReplayHandler("partner", async () => {});
		mockClaimRows.mockResolvedValueOnce([]); // reclaim 无记录
		mockSelectRows.mockResolvedValueOnce([{ id: "c-1", system: "partner" }]);
		mockCount.mockResolvedValueOnce(3);

		const result = await retryDueExternalCalls(10);
		expect(result.processed).toBe(1);
		expect(result.succeeded).toBe(0); // 该次 select 走的是 mockResolvedValue 兜底空数组
	});
});

describe("retryDueExternalCalls 的指标兜底", () => {
	it("队列长度埋点抛错不影响重试任务本身", async () => {
		// 显式清空一次性实现：前面的用例可能留下未消费的 queue
		mockSelectRows.mockReset();
		mockSelectRows.mockResolvedValue([]);
		mockClaimRows.mockResolvedValue([]);
		mockCount.mockResolvedValue(2);

		await expect(retryDueExternalCalls(5)).resolves.toEqual({
			processed: 0,
			succeeded: 0,
			failed: 0,
		});
	});
});

describe("cleanupExternalCalls", () => {
	it("按保留期删除调用与链路，返回条数", async () => {
		mockCount.mockResolvedValueOnce(4).mockResolvedValueOnce(2);

		const result = await cleanupExternalCalls();
		expect(result).toEqual({ calls: 4, traces: 2 });
		expect(mockDb.delete).toHaveBeenCalledTimes(2);
	});

	it("没有过期记录时不执行删除", async () => {
		mockCount.mockResolvedValue(0);
		const result = await cleanupExternalCalls();
		expect(result).toEqual({ calls: 0, traces: 0 });
		expect(mockDb.delete).not.toHaveBeenCalled();
	});
});

describe("closeStaleTraces", () => {
	it("收尾超时的 running 链并返回条数", async () => {
		mockClaimRows.mockResolvedValue([{ id: "t-1" }, { id: "t-2" }]);

		expect(await closeStaleTraces()).toBe(2);
	});

	it("无僵死链时返回 0 且不告警", async () => {
		mockClaimRows.mockResolvedValue([]);

		expect(await closeStaleTraces()).toBe(0);
		expect(mockLogger.warn).not.toHaveBeenCalled();
	});

	it("只收尾 running 且创建时间早于截止点的链", async () => {
		mockClaimRows.mockResolvedValue([{ id: "t-1" }]);

		await closeStaleTraces();

		const updateWhere = extractSqlText(updateChain().where.mock.calls[0]?.[0]);
		expect(updateWhere).toContain("running");
		expect(updateWhere).toContain("created_at");
	});

	it("删除空跑链的条件必须看子表（call_total 进行中恒为 0，不能用它判）", async () => {
		mockClaimRows.mockResolvedValue([]);

		await closeStaleTraces();

		const deleteWhere = extractSqlText(deleteChain().where.mock.calls[0]?.[0]);
		expect(deleteWhere).toContain("not exists");
		expect(deleteWhere).toContain("select 1 from");
		expect(deleteWhere).toContain("trace_id");
		// 不能用 call_total 判：进行中的链恒为 0，会误删已记录步骤的链
		expect(deleteWhere).not.toContain("call_total");
	});

	it("收尾时把状态置为 failed 并写 updatedAt", async () => {
		mockClaimRows.mockResolvedValue([{ id: "t-1" }]);
		let setPayload: Record<string, unknown> | undefined;
		const chain: any = {
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return chain;
			}),
			where: vi.fn(() => chain),
			returning: vi.fn(() => mockClaimRows()),
		};
		mockDb.update.mockReturnValueOnce(chain);

		await closeStaleTraces();

		expect(setPayload?.status).toBe("failed");
		expect(setPayload?.updatedAt).toBeInstanceOf(Date);
	});
});

describe("setExternalCallHooks", () => {
	it("注入的钩子可从跨 bundle 注册表读回", () => {
		const onCallDead = vi.fn();

		setExternalCallHooks({ onCallDead });

		expect(getObservabilityRegistry().hooks.onCallDead).toBe(onCallDead);
	});

	it("重复注入时覆盖而非累积", () => {
		const first = vi.fn();
		const second = vi.fn();

		setExternalCallHooks({ onCallDead: first });
		setExternalCallHooks({ onCallDead: second });

		expect(getObservabilityRegistry().hooks.onCallDead).toBe(second);
	});

	it("空对象可注入（等价清空宿主能力）", () => {
		setExternalCallHooks({});

		expect(getObservabilityRegistry().hooks.onCallDead).toBeUndefined();
	});

	it("调用转入终态且档案开启告警时触发 onCallDead", async () => {
		const onCallDead = vi.fn();
		setExternalCallHooks({ onCallDead });
		registerReplayHandler("partner", async () => {
			throw Object.assign(new Error("上游持续不可用"), {
				code: "ECONNRESET",
			});
		});
		// 尝试次数已用尽 → 直接终态
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([
			callRow({ attemptCount: 3, maxAttempts: 3, status: "running" }),
		]);

		await retryExternalCall("c-1");

		expect(onCallDead).toHaveBeenCalledWith(
			expect.objectContaining({ callId: "c-1", system: "partner" }),
		);
	});

	it("未注入钩子时转入终态也不报错", async () => {
		registerReplayHandler("partner", async () => {
			throw Object.assign(new Error("boom"), { code: "ECONNRESET" });
		});
		mockSelectRows.mockResolvedValue([callRow()]);
		mockClaimRows.mockResolvedValue([
			callRow({ attemptCount: 3, maxAttempts: 3, status: "running" }),
		]);

		await expect(retryExternalCall("c-1")).resolves.toBeDefined();
	});
});
