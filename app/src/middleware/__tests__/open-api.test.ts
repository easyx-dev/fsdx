/**
 * 开放 API 中间件纯函数：traceparent 解析与 Bearer 读取
 */

import { describe, expect, it } from "vitest";
import { readBearerToken } from "#/middleware/api-token";
import { parseTraceparent } from "#/middleware/open-api-observability";

const TRACE_ID = "4bf92f3577b34da6a3ce929d0e0e4736";
const SPAN_ID = "00f067aa0ba902b7";

describe("parseTraceparent", () => {
	it("解析合法 traceparent", () => {
		expect(parseTraceparent(`00-${TRACE_ID}-${SPAN_ID}-01`)).toEqual({
			traceKey: TRACE_ID,
			parentSpanId: SPAN_ID,
		});
	});

	it("大小写归一为小写", () => {
		expect(
			parseTraceparent(
				`00-${TRACE_ID.toUpperCase()}-${SPAN_ID.toUpperCase()}-01`,
			),
		).toEqual({ traceKey: TRACE_ID, parentSpanId: SPAN_ID });
	});

	it("缺失 / 结构不符 / version ff / 全零 id 一律丢弃", () => {
		expect(parseTraceparent(undefined)).toBeNull();
		expect(parseTraceparent("")).toBeNull();
		expect(parseTraceparent("not-a-traceparent")).toBeNull();
		expect(parseTraceparent(`ff-${TRACE_ID}-${SPAN_ID}-01`)).toBeNull();
		expect(parseTraceparent(`00-${"0".repeat(32)}-${SPAN_ID}-01`)).toBeNull();
		expect(parseTraceparent(`00-${TRACE_ID}-${"0".repeat(16)}-01`)).toBeNull();
	});
});

describe("readBearerToken", () => {
	it("读取 Bearer 令牌并去除空白", () => {
		expect(readBearerToken("Bearer abc.def ")).toBe("abc.def");
	});

	it("缺失 / 其他方案 / 空令牌返回 null", () => {
		expect(readBearerToken(undefined)).toBeNull();
		expect(readBearerToken("Basic abc")).toBeNull();
		expect(readBearerToken("Bearer   ")).toBeNull();
	});
});
