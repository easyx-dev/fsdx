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

import { getExternalCallAnalytics } from "#/services/external-call/external-call.analytics";
import {
	deleteExternalTarget,
	exportExternalCallsCsv,
	getExternalCallFilterOptions,
	getExternalCallStats,
	getTargetSuccessRates,
	listExternalCalls,
	retryCallByAdmin,
	saveExternalTarget,
} from "#/services/external-call/external-call.server";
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
			// KPI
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
