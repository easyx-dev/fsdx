/**
 * 外部系统档案预置测试：幂等补齐、预置字段口径、策略缓存失效
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockValues, mockOnConflict, mockInvalidate, mockLogger } =
	vi.hoisted(() => {
		const onConflict = vi.fn().mockResolvedValue(undefined);
		const values = vi.fn((_rows: Record<string, unknown>[]) => ({
			onConflictDoNothing: onConflict,
		}));
		return {
			mockValues: values,
			mockOnConflict: onConflict,
			mockInvalidate: vi.fn().mockResolvedValue(undefined),
			mockLogger: {
				debug: vi.fn(),
				info: vi.fn(),
				warn: vi.fn(),
				error: vi.fn(),
			},
			mockDb: { insert: vi.fn(() => ({ values })) },
		};
	});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/external-observability/external-call.cache", () => ({
	invalidateExternalTargetPolicy: mockInvalidate,
	getExternalTargetPolicy: vi.fn(),
	listEnabledTargetCodes: vi.fn().mockResolvedValue([]),
}));
vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));

import { ensureExternalTargetPresets } from "#/shared-services/external-observability/external-call.seed";

/** 本次插入的档案行 */
function insertedRows(): Record<string, unknown>[] {
	return mockValues.mock.calls[0]?.[0] as Record<string, unknown>[];
}

beforeEach(() => {
	vi.clearAllMocks();
	mockOnConflict.mockResolvedValue(undefined);
	mockInvalidate.mockResolvedValue(undefined);
});

describe("ensureExternalTargetPresets", () => {
	it("一次批量插入全部内置档案", async () => {
		await ensureExternalTargetPresets();

		expect(mockDb.insert).toHaveBeenCalledTimes(1);
		expect(insertedRows().length).toBeGreaterThanOrEqual(8);
	});

	it("用 onConflictDoNothing 保证幂等（已存在的档案不被覆盖）", async () => {
		await ensureExternalTargetPresets();

		expect(mockOnConflict).toHaveBeenCalledTimes(1);
	});

	it("预置行标记 isSystem 且默认启用", async () => {
		await ensureExternalTargetPresets();

		for (const row of insertedRows()) {
			expect(row.isSystem).toBe(true);
			expect(row.enabled).toBe(true);
		}
	});

	it("档案 code 不重复", async () => {
		await ensureExternalTargetPresets();

		const codes = insertedRows().map((row) => row.code);
		expect(new Set(codes).size).toBe(codes.length);
	});

	it("AI 档案不可重试（生成类调用有副作用与费用）", async () => {
		await ensureExternalTargetPresets();

		const ai = insertedRows().find((row) => row.code === "ai");
		expect(ai).toMatchObject({ kind: "ai", maxAttempts: 1 });
	});

	it("Demo 档案采全量快照便于观察脱敏", async () => {
		await ensureExternalTargetPresets();

		const demo = insertedRows().find((row) => row.code === "demo.mock");
		expect(demo).toMatchObject({ capture: "full" });
	});

	it("推送渠道档案关闭观测层告警（push 自身已有投递失败告警）", async () => {
		await ensureExternalTargetPresets();

		const pushRows = insertedRows().filter((row) =>
			String(row.code).startsWith("push."),
		);
		expect(pushRows.length).toBeGreaterThan(0);
		for (const row of pushRows) {
			expect(row.alertOnFailure).toBe(false);
		}
	});

	it("未显式关闭告警的档案默认开启", async () => {
		await ensureExternalTargetPresets();

		const ai = insertedRows().find((row) => row.code === "ai");
		expect(ai?.alertOnFailure).toBe(true);
	});

	it("预置后失效策略缓存（否则新档案要等 TTL 到期）", async () => {
		await ensureExternalTargetPresets();

		expect(mockInvalidate).toHaveBeenCalledTimes(1);
	});

	it("插入失败时向上抛出（启动 fail-fast）", async () => {
		mockOnConflict.mockRejectedValue(new Error("insert failed"));

		await expect(ensureExternalTargetPresets()).rejects.toThrow(
			"insert failed",
		);
		// 插入失败即不应假装缓存已刷新
		expect(mockInvalidate).not.toHaveBeenCalled();
	});
});
