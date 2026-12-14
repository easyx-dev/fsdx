/**
 * 外部调用管理面服务测试：列表分页、统计口径、档案 CRUD 与保护规则、重试编排、CSV 导出
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockDb,
	mockSelectRows,
	mockCount,
	mockReturning,
	mockLogCrud,
	mockRetryCall,
	mockRetryTrace,
	mockPrecheck,
} = vi.hoisted(() => {
	const selectRows = vi.fn().mockResolvedValue([]);
	const returning = vi.fn().mockResolvedValue([]);
	const insertChain: any = {
		values: vi.fn(() => insertChain),
		returning: vi.fn(() => returning()),
		onConflictDoNothing: vi.fn(() => Promise.resolve()),
	};
	const updateChain: any = {
		set: vi.fn(() => updateChain),
		where: vi.fn(() => updateChain),
		returning: vi.fn(() => returning()),
	};
	const execChain: any = {
		from: vi.fn(() => execChain),
		where: vi.fn(() => execChain),
		limit: vi.fn(() => execChain),
		offset: vi.fn(() => execChain),
		orderBy: vi.fn(() => execChain),
		groupBy: vi.fn(() => execChain),
		returning: vi.fn(() => returning()),
	};
	Object.defineProperty(execChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			selectRows().then(onFulfilled),
	});
	const count = vi.fn().mockResolvedValue(0);
	return {
		mockSelectRows: selectRows,
		mockCount: count,
		mockReturning: returning,
		mockLogCrud: vi.fn(),
		mockRetryCall: vi.fn(),
		mockRetryTrace: vi.fn(),
		mockPrecheck: vi.fn(),
		mockDb: {
			select: vi.fn(() => execChain),
			selectDistinct: vi.fn(() => execChain),
			insert: vi.fn(() => insertChain),
			update: vi.fn(() => updateChain),
			delete: vi.fn(() => execChain),
			$count: count,
		},
	};
});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/external-observability", () => ({
	precheckRetry: mockPrecheck,
	retryExternalCall: mockRetryCall,
	retryTraceFailures: mockRetryTrace,
	invalidateExternalTargetPolicy: vi.fn(),
}));
vi.mock("#/shared-services/operation-log/operation-log.server", () => ({
	logCrud: mockLogCrud,
}));

import {
	getExternalCallAnalytics,
	getExternalCallAnalyticsSystems,
} from "#/services/external-call/external-call.analytics";
import {
	deleteExternalTarget,
	exportExternalCallsCsv,
	getExternalCallDetail,
	getExternalCallFilterOptions,
	getExternalCallStats,
	getExternalTraceDetail,
	getTargetSuccessRates,
	listExternalCalls,
	listExternalTargets,
	listExternalTraces,
	listPendingRetryCalls,
	retryCallByAdmin,
	retryTraceByAdmin,
	saveExternalTarget,
} from "#/services/external-call/external-call.server";
import { extractSqlText } from "#/test-utils/sql-text";
import { RejectionError } from "#/utils/error-utils";

/** 一条调用记录 */
function row(overrides: Record<string, unknown> = {}) {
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
		errorKind: "network",
		lastError: "boom",
		httpStatus: null,
		durationMs: 12,
		requestId: null,
		operatorName: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		replayMode: "handler",
		replayKey: "k",
		replayPayload: null,
		...overrides,
	};
}

/** 一条档案记录 */
function targetRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "t-1",
		code: "partner",
		name: "合作方",
		kind: "http",
		baseUrl: null,
		timeoutMs: 10_000,
		maxAttempts: 3,
		capture: "meta",
		alertOnFailure: true,
		silenceWindowSeconds: 0,
		injectTraceparent: false,
		injectIdempotencyKey: false,
		enabled: true,
		isSystem: false,
		description: null,
		retryPolicy: {
			retryableKinds: ["timeout"],
			baseSeconds: 60,
			maxSeconds: 1800,
		},
		deletedAt: null,
		...overrides,
	};
}

/** 档案保存入参 */
const saveInput = {
	code: "partner",
	name: "合作方",
	kind: "http" as const,
	timeoutMs: 10_000,
	maxAttempts: 3,
	capture: "meta" as const,
	alertOnFailure: true,
	silenceWindowSeconds: 0,
	injectTraceparent: false,
	injectIdempotencyKey: false,
	enabled: true,
	retryableKinds: ["timeout" as const],
	baseSeconds: 60,
	maxSeconds: 1800,
};

/** 操作者 */
const operator = { id: "admin-1", username: "管理员" };

beforeEach(() => {
	vi.clearAllMocks();
	mockSelectRows.mockResolvedValue([]);
	mockCount.mockResolvedValue(0);
	mockPrecheck.mockReturnValue({ ok: true });
	mockRetryCall.mockResolvedValue({ executed: true, status: "success" });
});

describe("listExternalCalls", () => {
	it("返回标准分页结构并回填页码", async () => {
		mockSelectRows.mockResolvedValue([row()]);
		mockCount.mockResolvedValue(1);

		const result = await listExternalCalls({
			page: 2,
			pageSize: 20,
			status: "failed",
			keyword: "partner",
		});

		expect(result).toMatchObject({ total: 1, page: 2, pageSize: 20 });
		expect(result.records).toHaveLength(1);
	});

	it("page/pageSize 缺省时回落默认值", async () => {
		const result = await listExternalCalls({});
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});
});

describe("getExternalCallStats", () => {
	it("按 24h 数据计算成功率与 P95", async () => {
		mockCount.mockResolvedValueOnce(10).mockResolvedValueOnce(8);
		mockCount.mockResolvedValueOnce(3).mockResolvedValueOnce(1);
		// 第一次 select 是 P95 查询
		mockSelectRows.mockResolvedValueOnce([{ p95: 120 }]);

		const stats = await getExternalCallStats();
		expect(stats.total).toBe(10);
		expect(stats.success).toBe(8);
		expect(stats.successRate).toBe(80);
		expect(stats.p95DurationMs).toBe(120);
		expect(stats.pendingRetry).toBe(3);
		expect(stats.dead).toBe(1);
	});

	it("无调用时成功率为 0 而非 NaN", async () => {
		const stats = await getExternalCallStats();
		expect(stats.total).toBe(0);
		expect(stats.successRate).toBe(0);
	});
});

describe("getExternalCallFilterOptions", () => {
	it("汇总去重的系统、来源与归因，并过滤空归因", async () => {
		mockSelectRows
			.mockResolvedValueOnce([{ value: "partner" }, { value: "ai" }])
			.mockResolvedValueOnce([{ value: "push" }])
			.mockResolvedValueOnce([{ value: "network" }, { value: null }]);

		const options = await getExternalCallFilterOptions();
		expect(options.systems).toEqual(["ai", "partner"]);
		expect(options.sources).toEqual(["push"]);
		expect(options.errorKinds).toEqual(["network"]);
	});
});

describe("saveExternalTarget", () => {
	it("新建：code 已存在时拒绝", async () => {
		mockSelectRows.mockResolvedValue([{ id: "t-1" }]);
		await expect(
			saveExternalTarget(saveInput, operator),
		).rejects.toBeInstanceOf(RejectionError);
	});

	it("新建成功：写入并审计", async () => {
		mockSelectRows.mockResolvedValueOnce([]);
		mockReturning.mockResolvedValueOnce([targetRow()]);

		const created = await saveExternalTarget(saveInput, operator);
		expect(created.code).toBe("partner");
		expect(mockLogCrud).toHaveBeenCalledWith(
			operator,
			"external-call",
			"create-target",
			expect.objectContaining({ name: "partner" }),
			expect.anything(),
		);
	});

	it("编辑：记录不存在时拒绝", async () => {
		mockReturning.mockResolvedValueOnce([]);
		await expect(
			saveExternalTarget({ ...saveInput, id: "missing" }, operator),
		).rejects.toBeInstanceOf(RejectionError);
	});
});

describe("deleteExternalTarget", () => {
	it("预置档案不可删除", async () => {
		mockSelectRows.mockResolvedValue([targetRow({ isSystem: true })]);
		await expect(deleteExternalTarget("t-1", operator)).rejects.toBeInstanceOf(
			RejectionError,
		);
	});

	it("普通档案软删除并审计", async () => {
		mockSelectRows.mockResolvedValue([targetRow()]);
		await deleteExternalTarget("t-1", operator);
		expect(mockLogCrud).toHaveBeenCalledWith(
			operator,
			"external-call",
			"delete-target",
			expect.anything(),
			expect.anything(),
		);
	});

	it("记录不存在时拒绝", async () => {
		mockSelectRows.mockResolvedValue([]);
		await expect(
			deleteExternalTarget("missing", operator),
		).rejects.toBeInstanceOf(RejectionError);
	});
});

describe("retryCallByAdmin", () => {
	it("前置校验不通过时以 RejectionError 拒绝", async () => {
		mockSelectRows.mockResolvedValue([row()]);
		mockPrecheck.mockReturnValue({ ok: false, reason: "该调用声明为不可重试" });

		await expect(retryCallByAdmin("c-1", { operator })).rejects.toBeInstanceOf(
			RejectionError,
		);
		expect(mockRetryCall).not.toHaveBeenCalled();
	});

	it("引擎未执行时拒绝（已被处理或未到重试时间）", async () => {
		mockSelectRows.mockResolvedValue([row()]);
		mockRetryCall.mockResolvedValue({ executed: false });

		await expect(retryCallByAdmin("c-1", { operator })).rejects.toBeInstanceOf(
			RejectionError,
		);
	});

	it("成功时返回状态并写审计", async () => {
		mockSelectRows.mockResolvedValue([row()]);
		const result = await retryCallByAdmin("c-1", { operator });

		expect(result).toEqual({ status: "success" });
		expect(mockLogCrud).toHaveBeenCalledWith(
			operator,
			"external-call",
			"retry",
			expect.objectContaining({ id: "c-1" }),
			expect.anything(),
		);
	});

	it("记录不存在时拒绝", async () => {
		mockSelectRows.mockResolvedValue([]);
		await expect(
			retryCallByAdmin("missing", { operator }),
		).rejects.toBeInstanceOf(RejectionError);
	});
});

describe("getTargetSuccessRates", () => {
	it("按系统汇总 24h 成功率，无调用时为 null", async () => {
		mockSelectRows.mockResolvedValue([
			{ system: "partner", total: 10, success: 9 },
			{ system: "ai", total: 0, success: 0 },
		]);

		const rates = await getTargetSuccessRates();
		expect(rates.get("partner")).toBe(90);
		expect(rates.get("ai")).toBeNull();
	});
});

describe("exportExternalCallsCsv", () => {
	it("压掉公式前缀，避免 Excel 把上游文案当公式求值", async () => {
		mockSelectRows.mockResolvedValue([
			row({ lastError: '=HYPERLINK("http://evil","x")' }),
		]);
		mockCount.mockResolvedValue(1);

		const { csv } = await exportExternalCallsCsv({});
		expect(csv).toContain("'=HYPERLINK");
		expect(csv).not.toContain(",=HYPERLINK");
	});

	it("输出表头与转义后的行，含逗号/引号时正确包裹", async () => {
		mockSelectRows.mockResolvedValue([
			row({ lastError: 'HTTP 500: "boom", retry later' }),
		]);
		mockCount.mockResolvedValue(1);

		const { csv, truncated } = await exportExternalCallsCsv({});
		expect(truncated).toBe(false);
		expect(csv.split("\r\n")[0]).toContain("调用时间");
		expect(csv).toContain('"HTTP 500: ""boom"", retry later"');
	});
});

describe("getExternalCallAnalytics", () => {
	it("计算失败率与重试次数（尝试数 - 首次尝试）", async () => {
		mockSelectRows
			// 摘要指标
			.mockResolvedValueOnce([{ total: 10, failed: 4, dead: 1, p95: 200 }])
			// 趋势
			.mockResolvedValueOnce([{ bucket: "01-01", series: "partner", value: 3 }])
			// 维度排行
			.mockResolvedValueOnce([{ name: "partner", count: 6 }])
			// 归因排行
			.mockResolvedValueOnce([{ name: "network", count: 4 }])
			// 延迟分位
			.mockResolvedValueOnce([
				{ system: "partner", p50: 10, p95: 60, p99: 90, samples: 6 },
			])
			// 重试条数（attempt_no > 1）
			.mockResolvedValueOnce([{ count: 3 }]);

		const result = await getExternalCallAnalytics({
			startTime: "2026-01-01T00:00:00Z",
			endTime: "2026-01-02T00:00:00Z",
			granularity: "day",
			groupBy: "system",
		});

		expect(result.totalCalls).toBe(10);
		expect(result.failedCalls).toBe(4);
		expect(result.failureRate).toBeCloseTo(0.4);
		expect(result.retryAttempts).toBe(3);
		expect(result.groupRanking[0]).toMatchObject({ name: "partner", ratio: 1 });
		expect(result.latencyBySystem[0]).toMatchObject({ p95: 60 });
		expect(result.timeSeries[0]).toMatchObject({ date: "01-01", value: 3 });
	});
});

/** 一条尝试记录 */
function attemptRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "a-1",
		callId: "c-1",
		attemptNo: 1,
		trigger: "initial",
		status: "failed",
		httpStatus: null,
		durationMs: 8,
		errorKind: "network",
		operatorName: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		...overrides,
	};
}

/** 一条链路记录 */
function traceRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "t-1",
		traceKey: "key-1",
		source: "manual",
		sourceRef: "ref-1",
		name: "链路一",
		status: "completed",
		callTotal: 2,
		callSuccess: 1,
		callFailed: 1,
		durationMs: 30,
		context: null,
		requestId: null,
		operatorId: null,
		operatorName: null,
		operatorType: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		...overrides,
	};
}

/** 第 n 次 select 用到的查询链（mockDb.select 恒返回同一链对象） */
function selectChain(): any {
	return mockDb.select.mock.results[0]?.value;
}

describe("getExternalCallDetail", () => {
	it("调用记录不存在时抛出可解释拒绝", async () => {
		mockSelectRows.mockResolvedValue([]);

		await expect(getExternalCallDetail("c-ghost")).rejects.toThrow(
			"调用记录不存在",
		);
	});

	it("返回调用行、尝试列表与所属链路", async () => {
		mockSelectRows
			.mockResolvedValueOnce([row()])
			.mockResolvedValueOnce([attemptRow(), attemptRow({ id: "a-2" })])
			.mockResolvedValueOnce([traceRow()]);

		const result = await getExternalCallDetail("c-1");

		expect(result.call.id).toBe("c-1");
		expect(result.attempts.map((a) => a.id)).toEqual(["a-1", "a-2"]);
		expect(result.trace?.id).toBe("t-1");
	});

	it("无 traceId 时不查链路", async () => {
		mockSelectRows
			.mockResolvedValueOnce([row({ traceId: null })])
			.mockResolvedValueOnce([]);

		const result = await getExternalCallDetail("c-1");

		expect(result.trace).toBeUndefined();
		expect(mockDb.select).toHaveBeenCalledTimes(2);
	});

	it("precheck 拒绝时回填不可重试原因", async () => {
		mockSelectRows
			.mockResolvedValueOnce([row({ traceId: null })])
			.mockResolvedValueOnce([]);
		mockPrecheck.mockReturnValue({ ok: false, reason: "已超过重试窗口" });

		const result = await getExternalCallDetail("c-1");

		expect(result.retryBlockedReason).toBe("已超过重试窗口");
	});

	it("precheck 通过时不带阻断原因", async () => {
		mockSelectRows
			.mockResolvedValueOnce([row({ traceId: null })])
			.mockResolvedValueOnce([]);
		mockPrecheck.mockReturnValue({ ok: true });

		const result = await getExternalCallDetail("c-1");

		expect(result.retryBlockedReason).toBeUndefined();
	});
});

describe("listExternalTraces", () => {
	it("返回标准分页结构", async () => {
		mockSelectRows.mockResolvedValue([traceRow()]);
		mockCount.mockResolvedValue(7);

		const result = await listExternalTraces({ page: 2, pageSize: 5 });

		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(7);
		expect(result.page).toBe(2);
		expect(result.pageSize).toBe(5);
	});

	it("缺省分页参数回落为第 1 页 20 条", async () => {
		mockSelectRows.mockResolvedValue([]);

		const result = await listExternalTraces({});

		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("来源与状态筛选进 where", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listExternalTraces({ source: "manual", status: "failed" });

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("source");
		expect(where).toContain("manual");
		expect(where).toContain("status");
		expect(where).toContain("failed");
	});

	it("关键词对 source_ref 与 name 做 ilike 模糊匹配", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listExternalTraces({ keyword: "  订单  " });

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("ilike");
		expect(where).toContain("source_ref");
		expect(where).toContain("name");
		// 关键词两端空格被裁掉
		expect(where).toContain("订单");
	});

	it("空白关键词不生成模糊条件", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listExternalTraces({ keyword: "   " });

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).not.toContain("ilike");
	});

	it("时间范围筛选进 where", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listExternalTraces({
			startTime: "2026-01-01T00:00:00Z",
			endTime: "2026-01-02T00:00:00Z",
		});

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("created_at");
		expect(where).toContain(">=");
		expect(where).toContain("<=");
	});

	it("非法时间字符串被忽略而不进条件", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listExternalTraces({ startTime: "not-a-date" });

		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).not.toContain(">=");
	});

	it("非法排序字段回退到默认 created_at", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listExternalTraces({ sortField: "callTotal", sortOrder: "ascend" });

		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]?.[0]);
		expect(orderBy).toContain("created_at");
		expect(orderBy).toContain("asc");
	});
});

describe("getExternalTraceDetail", () => {
	it("链路不存在时抛出可解释拒绝", async () => {
		mockSelectRows.mockResolvedValue([]);

		await expect(getExternalTraceDetail("t-ghost")).rejects.toThrow(
			"调用链不存在",
		);
	});

	it("返回链路与按步序排列的调用", async () => {
		mockSelectRows
			.mockResolvedValueOnce([traceRow()])
			.mockResolvedValueOnce([
				row({ stepIndex: 1 }),
				row({ id: "c-2", stepIndex: 2 }),
			]);

		const result = await getExternalTraceDetail("t-1");

		expect(result.trace.id).toBe("t-1");
		expect(result.calls.map((c) => c.id)).toEqual(["c-1", "c-2"]);
		// 瀑布图依赖步序排序（两个排序键都传进 orderBy）
		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]);
		expect(orderBy).toContain("step_index");
		expect(orderBy).toContain("created_at");
	});
});

describe("retryTraceByAdmin", () => {
	it("委托重试引擎并返回结果", async () => {
		mockRetryTrace.mockResolvedValue({ attempted: 3, succeeded: 2 });

		const result = await retryTraceByAdmin("t-1", operator);

		expect(result).toEqual({ attempted: 3, succeeded: 2 });
		expect(mockRetryTrace).toHaveBeenCalledWith("t-1", {
			operator: { id: "admin-1", name: "管理员" },
		});
	});

	it("落一条链路级重试审计", async () => {
		mockRetryTrace.mockResolvedValue({ attempted: 1, succeeded: 1 });

		await retryTraceByAdmin("t-1", operator);

		expect(mockLogCrud).toHaveBeenCalledWith(
			operator,
			"external-call",
			"retry-trace",
			{ id: "t-1" },
			{ targetType: "external_trace", detail: { attempted: 1, succeeded: 1 } },
		);
	});
});

describe("listExternalTargets", () => {
	it("只取未删除档案并按 code 升序", async () => {
		mockSelectRows.mockResolvedValue([targetRow()]);

		const result = await listExternalTargets();

		expect(result).toHaveLength(1);
		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("deleted_at");
		expect(where).toContain("is null");
		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]?.[0]);
		expect(orderBy).toContain("code");
	});

	it("无档案时返回空数组", async () => {
		mockSelectRows.mockResolvedValue([]);

		expect(await listExternalTargets()).toEqual([]);
	});
});

describe("listPendingRetryCalls", () => {
	it("默认取最近 5 条失败调用", async () => {
		mockSelectRows.mockResolvedValue([row()]);

		const result = await listPendingRetryCalls();

		expect(result).toHaveLength(1);
		expect(selectChain().limit).toHaveBeenCalledWith(5);
		const where = extractSqlText(selectChain().where.mock.calls[0]?.[0]);
		expect(where).toContain("status");
		expect(where).toContain("failed");
	});

	it("按创建时间倒序（最新失败优先）", async () => {
		mockSelectRows.mockResolvedValue([]);

		await listPendingRetryCalls(1);

		expect(selectChain().limit).toHaveBeenCalledWith(1);
		const orderBy = extractSqlText(selectChain().orderBy.mock.calls[0]?.[0]);
		expect(orderBy).toContain("created_at");
		expect(orderBy).toContain("desc");
	});
});

describe("getExternalCallAnalyticsSystems", () => {
	it("返回去重排序后的系统标识", async () => {
		mockSelectRows.mockResolvedValue([{ system: "zeta" }, { system: "alpha" }]);

		expect(await getExternalCallAnalyticsSystems()).toEqual(["alpha", "zeta"]);
	});

	it("无调用记录时返回空数组", async () => {
		mockSelectRows.mockResolvedValue([]);

		expect(await getExternalCallAnalyticsSystems()).toEqual([]);
	});

	it("用 selectDistinct 取值而非全量拉取", async () => {
		mockSelectRows.mockResolvedValue([]);

		await getExternalCallAnalyticsSystems();

		expect(mockDb.selectDistinct).toHaveBeenCalledTimes(1);
		expect(mockDb.select).not.toHaveBeenCalled();
	});
});
