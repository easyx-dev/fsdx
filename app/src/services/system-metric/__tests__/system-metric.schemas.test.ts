/**
 * 系统监控入参校验测试：历史趋势时间范围与按需巡查开关
 */
import { describe, expect, it } from "vitest";
import {
	forceQuerySchema,
	systemMetricHistorySchema,
} from "#/services/system-metric/system-metric.schemas";
import { SYSTEM_METRIC_RANGES } from "#/services/system-metric/system-metric.types";

describe("systemMetricHistorySchema", () => {
	it("接受全部受支持的时间范围", () => {
		for (const range of SYSTEM_METRIC_RANGES) {
			expect(systemMetricHistorySchema.safeParse({ range }).success).toBe(true);
		}
	});

	it("缺 range 被拒绝", () => {
		expect(systemMetricHistorySchema.safeParse({}).success).toBe(false);
	});

	it("非法 range 被拒绝（取值由常量表约束，不开放任意字符串）", () => {
		expect(systemMetricHistorySchema.safeParse({ range: "30d" }).success).toBe(
			false,
		);
		expect(systemMetricHistorySchema.safeParse({ range: "" }).success).toBe(
			false,
		);
	});

	it("range 必须为字符串枚举而非数值", () => {
		expect(systemMetricHistorySchema.safeParse({ range: 1 }).success).toBe(
			false,
		);
	});
});

describe("forceQuerySchema", () => {
	it("空入参通过（force 缺省即不强制重算）", () => {
		const parsed = forceQuerySchema.parse({});

		expect(parsed.force).toBeUndefined();
	});

	it("force 为布尔时透传", () => {
		expect(forceQuerySchema.parse({ force: true }).force).toBe(true);
		expect(forceQuerySchema.parse({ force: false }).force).toBe(false);
	});

	it("force 非布尔被拒绝", () => {
		expect(forceQuerySchema.safeParse({ force: "true" }).success).toBe(false);
		expect(forceQuerySchema.safeParse({ force: 1 }).success).toBe(false);
	});
});
