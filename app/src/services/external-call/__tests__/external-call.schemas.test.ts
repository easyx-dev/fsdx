/**
 * 外部调用可观测入参校验测试：列表筛选、重试、档案保存、分析查询与 Demo 入参
 */
import { describe, expect, it } from "vitest";
import {
	demoCallSchema,
	demoChainSchema,
	demoStreamSchema,
	externalCallAnalyticsSchema,
	externalCallListSchema,
	externalCallRetrySchema,
	externalCallStatusSchema,
	externalCaptureSchema,
	externalErrorKindSchema,
	externalTargetKindSchema,
	externalTargetUpsertSchema,
	externalTraceListSchema,
	externalTraceRetrySchema,
} from "#/services/external-call/external-call.schemas";

/** 一份合法的档案保存入参 */
const targetInput = {
	code: "partner.api",
	name: "合作方",
	kind: "http",
	timeoutMs: 10_000,
	maxAttempts: 3,
	capture: "meta",
	alertOnFailure: true,
	silenceWindowSeconds: 0,
	injectTraceparent: false,
	injectIdempotencyKey: false,
	enabled: true,
	retryableKinds: ["timeout", "network"],
	baseSeconds: 60,
	maxSeconds: 1800,
};

describe("枚举 schema", () => {
	it("调用状态仅接受既有取值", () => {
		for (const status of [
			"running",
			"success",
			"failed",
			"dead",
			"skipped",
			"canceled",
		]) {
			expect(externalCallStatusSchema.safeParse(status).success).toBe(true);
		}
		expect(externalCallStatusSchema.safeParse("pending").success).toBe(false);
	});

	it("归因与采集级别枚举固定", () => {
		expect(externalErrorKindSchema.safeParse("rate_limit").success).toBe(true);
		expect(externalErrorKindSchema.safeParse("boom").success).toBe(false);
		expect(externalCaptureSchema.safeParse("full").success).toBe(true);
		expect(externalCaptureSchema.safeParse("all").success).toBe(false);
	});

	it("外部系统分类枚举固定", () => {
		for (const kind of ["http", "webhook", "ai", "push", "custom"]) {
			expect(externalTargetKindSchema.safeParse(kind).success).toBe(true);
		}
		expect(externalTargetKindSchema.safeParse("grpc").success).toBe(false);
	});
});

describe("externalCallListSchema", () => {
	it("空入参通过校验（全量筛选可缺省）", () => {
		expect(externalCallListSchema.safeParse({}).success).toBe(true);
	});

	it("状态 / 系统 / 来源 / 归因 / 链路筛选透传", () => {
		const parsed = externalCallListSchema.parse({
			status: "failed",
			system: "partner",
			source: "push",
			errorKind: "timeout",
			traceId: "t-1",
		});

		expect(parsed).toMatchObject({
			status: "failed",
			system: "partner",
			source: "push",
			errorKind: "timeout",
			traceId: "t-1",
		});
	});

	it("非法状态被拒绝", () => {
		expect(
			externalCallListSchema.safeParse({ status: "unknown-status" }).success,
		).toBe(false);
	});

	it("关键词超长被拒绝（≤200）", () => {
		expect(
			externalCallListSchema.safeParse({ keyword: "a".repeat(201) }).success,
		).toBe(false);
	});

	it("系统名超长被拒绝（≤100）", () => {
		expect(
			externalCallListSchema.safeParse({ system: "a".repeat(101) }).success,
		).toBe(false);
	});

	it("分页仍受基座约束（每页 ≤100）", () => {
		expect(externalCallListSchema.safeParse({ pageSize: 101 }).success).toBe(
			false,
		);
	});

	it("排序方向非法被拒绝", () => {
		expect(externalCallListSchema.safeParse({ sortOrder: "asc" }).success).toBe(
			false,
		);
	});
});

describe("externalTraceListSchema", () => {
	it("链路状态枚举与调用状态不同（success / partial）", () => {
		expect(
			externalTraceListSchema.safeParse({ status: "partial" }).success,
		).toBe(true);
		// dead 是调用级状态，不是链路级
		expect(externalTraceListSchema.safeParse({ status: "dead" }).success).toBe(
			false,
		);
	});

	it("来源与关键词筛选通过", () => {
		expect(
			externalTraceListSchema.safeParse({ source: "open-api", keyword: "订单" })
				.success,
		).toBe(true);
	});
});

describe("重试入参 schema", () => {
	it("单条重试缺 id 被拒绝", () => {
		expect(externalCallRetrySchema.safeParse({}).success).toBe(false);
		expect(externalCallRetrySchema.safeParse({ id: "" }).success).toBe(false);
	});

	it("force 为可选布尔", () => {
		expect(externalCallRetrySchema.safeParse({ id: "c-1" }).success).toBe(true);
		expect(
			externalCallRetrySchema.safeParse({ id: "c-1", force: true }).success,
		).toBe(true);
		expect(
			externalCallRetrySchema.safeParse({ id: "c-1", force: "yes" }).success,
		).toBe(false);
	});

	it("链路重试缺 traceId 被拒绝", () => {
		expect(externalTraceRetrySchema.safeParse({}).success).toBe(false);
		expect(externalTraceRetrySchema.safeParse({ traceId: "t-1" }).success).toBe(
			true,
		);
	});
});

describe("externalTargetUpsertSchema", () => {
	it("合法档案通过校验", () => {
		expect(externalTargetUpsertSchema.safeParse(targetInput).success).toBe(
			true,
		);
	});

	it("id 可选（新建与编辑共用同一 schema）", () => {
		const parsed = externalTargetUpsertSchema.parse({
			...targetInput,
			id: "t-1",
		});

		expect(parsed.id).toBe("t-1");
	});

	it("缺 name 被拒绝", () => {
		const { name: _name, ...rest } = targetInput;
		expect(externalTargetUpsertSchema.safeParse(rest).success).toBe(false);
	});

	it("系统标识含大写或非法字符被拒绝", () => {
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				code: "Partner/API",
			}).success,
		).toBe(false);
	});

	it("系统标识允许点、下划线与短横线", () => {
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				code: "push.ding-talk_v2",
			}).success,
		).toBe(true);
	});

	it("超时越界被拒绝（100–300000）", () => {
		expect(
			externalTargetUpsertSchema.safeParse({ ...targetInput, timeoutMs: 99 })
				.success,
		).toBe(false);
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				timeoutMs: 300_001,
			}).success,
		).toBe(false);
	});

	it("最大尝试数越界被拒绝（1–10）", () => {
		expect(
			externalTargetUpsertSchema.safeParse({ ...targetInput, maxAttempts: 0 })
				.success,
		).toBe(false);
		expect(
			externalTargetUpsertSchema.safeParse({ ...targetInput, maxAttempts: 11 })
				.success,
		).toBe(false);
	});

	it("静默窗口越界被拒绝（0–86400）", () => {
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				silenceWindowSeconds: 86_401,
			}).success,
		).toBe(false);
	});

	it("退避秒数越界被拒绝", () => {
		expect(
			externalTargetUpsertSchema.safeParse({ ...targetInput, baseSeconds: 0 })
				.success,
		).toBe(false);
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				maxSeconds: 86_401,
			}).success,
		).toBe(false);
	});

	it("可重试归因数组允许为空（沿用全局默认）", () => {
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				retryableKinds: [],
			}).success,
		).toBe(true);
	});

	it("可重试归因含非法取值被拒绝", () => {
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				retryableKinds: ["boom"],
			}).success,
		).toBe(false);
	});

	it("描述超长被拒绝（≤1000）", () => {
		expect(
			externalTargetUpsertSchema.safeParse({
				...targetInput,
				description: "a".repeat(1001),
			}).success,
		).toBe(false);
	});

	it("超时 / 尝试数 / 静默窗口必须为整数", () => {
		expect(
			externalTargetUpsertSchema.safeParse({ ...targetInput, timeoutMs: 1.5 })
				.success,
		).toBe(false);
	});
});

describe("externalCallAnalyticsSchema", () => {
	it("缺时间范围被拒绝", () => {
		expect(
			externalCallAnalyticsSchema.safeParse({ startTime: "2026-01-01" })
				.success,
		).toBe(false);
	});

	it("粒度与维度补默认值", () => {
		const parsed = externalCallAnalyticsSchema.parse({
			startTime: "2026-01-01T00:00:00Z",
			endTime: "2026-01-02T00:00:00Z",
		});

		expect(parsed.granularity).toBe("day");
		expect(parsed.groupBy).toBe("system");
	});

	it("非法粒度或维度被拒绝", () => {
		expect(
			externalCallAnalyticsSchema.safeParse({
				startTime: "a",
				endTime: "b",
				granularity: "minute",
			}).success,
		).toBe(false);
		expect(
			externalCallAnalyticsSchema.safeParse({
				startTime: "a",
				endTime: "b",
				groupBy: "url",
			}).success,
		).toBe(false);
	});
});

describe("Demo 调试台 schema", () => {
	it("单次调用 outcome 枚举固定", () => {
		expect(demoCallSchema.safeParse({ outcome: "rate_limit" }).success).toBe(
			true,
		);
		expect(demoCallSchema.safeParse({ outcome: "explode" }).success).toBe(
			false,
		);
	});

	it("单次调用缺 outcome 被拒绝", () => {
		expect(demoCallSchema.safeParse({}).success).toBe(false);
	});

	it("多步链路补默认值（不失败 / 中断模式）", () => {
		const parsed = demoChainSchema.parse({});

		expect(parsed.failAt).toBe(0);
		expect(parsed.failMode).toBe("abort");
	});

	it("failAt 越界被拒绝（0–3）", () => {
		expect(demoChainSchema.safeParse({ failAt: 4 }).success).toBe(false);
		expect(demoChainSchema.safeParse({ failAt: -1 }).success).toBe(false);
	});

	it("failMode 非法枚举被拒绝", () => {
		expect(demoChainSchema.safeParse({ failMode: "ignore" }).success).toBe(
			false,
		);
	});

	it("流式模式枚举固定", () => {
		expect(demoStreamSchema.safeParse({ mode: "abandon" }).success).toBe(true);
		expect(demoStreamSchema.safeParse({ mode: "stop" }).success).toBe(false);
	});
});
