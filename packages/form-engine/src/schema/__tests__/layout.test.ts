/**
 * 三端栅格解析：桌面 span、平板/手机覆盖与默认收缩规则
 */
import { describe, expect, it } from "vitest";
import { resolveSpan } from "../layout";

describe("resolveSpan", () => {
	it("桌面使用 span，未指定时用 columns 默认值", () => {
		expect(resolveSpan({ span: 8 }, 24, "desktop")).toBe(8);
		expect(resolveSpan({}, 24, "desktop")).toBe(24);
		expect(resolveSpan({}, 12, "desktop")).toBe(12);
	});

	it("平板默认：≤12 收缩为 12，整行保持 24", () => {
		expect(resolveSpan({ span: 8 }, 24, "tablet")).toBe(12);
		expect(resolveSpan({ span: 12 }, 24, "tablet")).toBe(12);
		expect(resolveSpan({ span: 16 }, 24, "tablet")).toBe(24);
	});

	it("手机默认整行 24", () => {
		expect(resolveSpan({ span: 8 }, 24, "mobile")).toBe(24);
	});

	it("显式覆盖优先于默认规则", () => {
		expect(resolveSpan({ span: 8, spanTablet: 16 }, 24, "tablet")).toBe(16);
		expect(resolveSpan({ span: 8, spanMobile: 12 }, 24, "mobile")).toBe(12);
	});

	it("越界值 clamp 到 1..24", () => {
		expect(resolveSpan({ spanTablet: 0 }, 24, "tablet")).toBe(1);
		expect(resolveSpan({ spanMobile: 99 }, 24, "mobile")).toBe(24);
	});
});
