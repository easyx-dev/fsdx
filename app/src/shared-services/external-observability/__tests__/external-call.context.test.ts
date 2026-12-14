/**
 * 外部调用链 ID 生成测试：W3C trace-id / span-id 形态与 traceparent 组装
 */
import { describe, expect, it } from "vitest";
import {
	formatTraceparent,
	newSpanId,
	newTraceKey,
} from "#/shared-services/external-observability/external-call.context";

describe("newTraceKey", () => {
	it("生成 32 位小写十六进制的 W3C trace-id", () => {
		expect(newTraceKey()).toMatch(/^[0-9a-f]{32}$/);
	});

	it("多次生成互不相同", () => {
		const keys = new Set(Array.from({ length: 200 }, () => newTraceKey()));

		expect(keys.size).toBe(200);
	});

	it("去掉 UUID 的连字符（长度恰为 32）", () => {
		for (let i = 0; i < 20; i++) {
			expect(newTraceKey()).toHaveLength(32);
			expect(newTraceKey()).not.toContain("-");
		}
	});
});

describe("newSpanId", () => {
	it("生成 16 位小写十六进制的 W3C span-id", () => {
		expect(newSpanId()).toMatch(/^[0-9a-f]{16}$/);
	});

	it("多次生成互不相同", () => {
		const spans = new Set(Array.from({ length: 200 }, () => newSpanId()));

		expect(spans.size).toBe(200);
	});

	it("长度恰为 16（trace-id 的前 16 位不足以表达 span 唯一性，故单独生成）", () => {
		for (let i = 0; i < 20; i++) {
			expect(newSpanId()).toHaveLength(16);
		}
	});
});

describe("formatTraceparent", () => {
	const traceKey = "0af7651916cd43dd8448eb211c80319c";
	const spanId = "b7ad6b7169203331";

	it("按 W3C 格式组装并固定采样标记 01", () => {
		expect(formatTraceparent(traceKey, spanId)).toBe(
			`00-${traceKey}-${spanId}-01`,
		);
	});

	it("缺少 trace-id 时返回 undefined（组件不完整即不透传）", () => {
		expect(formatTraceparent(undefined, spanId)).toBeUndefined();
	});

	it("缺少 span-id 时返回 undefined", () => {
		expect(formatTraceparent(traceKey, undefined)).toBeUndefined();
	});

	it("两者都缺时返回 undefined", () => {
		expect(formatTraceparent(undefined, undefined)).toBeUndefined();
	});

	it("空字符串视为缺失（避免产出非法 traceparent 头）", () => {
		expect(formatTraceparent("", spanId)).toBeUndefined();
		expect(formatTraceparent(traceKey, "")).toBeUndefined();
	});

	it("用生成的 ID 组装出的头可被 W3C 格式校验", () => {
		const header = formatTraceparent(newTraceKey(), newSpanId());

		expect(header).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
	});
});
