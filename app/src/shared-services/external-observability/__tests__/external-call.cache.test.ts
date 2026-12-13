/**
 * 策略缓存测试：查库失败不得让采集入口抛错（观测故障不打断业务）
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockSelectRows, mockLogger } = vi.hoisted(() => {
	const selectRows = vi.fn().mockResolvedValue([]);
	const execChain: any = {
		from: vi.fn(() => execChain),
		where: vi.fn(() => execChain),
		limit: vi.fn(() => selectRows()),
	};
	Object.defineProperty(execChain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			selectRows().then(onFulfilled),
	});
	return {
		mockSelectRows: selectRows,
		mockLogger: {
			debug: vi.fn(),
			info: vi.fn(),
			warn: vi.fn(),
			error: vi.fn(),
		},
		mockDb: { select: vi.fn(() => execChain) },
	};
});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/logger", () => ({ logger: mockLogger }));

import {
	getExternalTargetPolicy,
	invalidateExternalTargetPolicy,
} from "#/shared-services/external-observability/external-call.cache";

beforeEach(async () => {
	vi.clearAllMocks();
	await invalidateExternalTargetPolicy();
	mockSelectRows.mockResolvedValue([]);
});

describe("getExternalTargetPolicy", () => {
	it("未登记的系统回落默认策略并缓存", async () => {
		const first = await getExternalTargetPolicy("unknown.system");
		const second = await getExternalTargetPolicy("unknown.system");

		expect(first).toMatchObject({ code: "unknown.system", registered: false });
		// 缓存值经 JSON 往返，命中读到的是等值新对象
		expect(second).toEqual(first);
		// 第二次命中缓存，不再查库
		expect(mockDb.select).toHaveBeenCalledTimes(1);
	});

	it("查库失败时回落默认策略且不抛错（不缓存失败结果）", async () => {
		mockSelectRows.mockRejectedValue(new Error("db down"));

		await expect(getExternalTargetPolicy("partner")).resolves.toMatchObject({
			code: "partner",
			registered: false,
		});
		expect(mockLogger.warn).toHaveBeenCalled();

		// 恢复后应重新读库并拿到档案（失败结果没有被缓存）
		mockSelectRows.mockResolvedValue([
			{
				code: "partner",
				enabled: true,
				deletedAt: null,
				timeoutMs: 5000,
				maxAttempts: 4,
				capture: "full",
				alertOnFailure: false,
				silenceWindowSeconds: 0,
				injectTraceparent: false,
				injectIdempotencyKey: false,
				retryPolicy: null,
			},
		]);
		await expect(getExternalTargetPolicy("partner")).resolves.toMatchObject({
			registered: true,
			timeoutMs: 5000,
			maxAttempts: 4,
			capture: "full",
		});
	});

	it("档案只能收窄可重试归因，不能放宽到非幂等归因", async () => {
		mockSelectRows.mockResolvedValue([
			{
				code: "partner",
				enabled: true,
				deletedAt: null,
				timeoutMs: 10000,
				maxAttempts: 3,
				capture: "meta",
				alertOnFailure: true,
				silenceWindowSeconds: 0,
				injectTraceparent: false,
				injectIdempotencyKey: false,
				// 档案里塞了不可重试的归因，应被过滤掉
				retryPolicy: { retryableKinds: ["http_5xx", "auth"] },
			},
		]);

		const policy = await getExternalTargetPolicy("partner");
		expect(policy.retryableKinds).toEqual(["http_5xx"]);
	});
});
