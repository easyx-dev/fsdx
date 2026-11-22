/**
 * 脱敏与截断测试：凭据打码、词级判定、URL 抹除、容量收敛
 */
import { describe, expect, it } from "vitest";
import {
	capPayload,
	capReplayPayload,
	isSensitiveKey,
	payloadSize,
	REDACTED_MASK,
	redactHeaders,
	redactUrl,
	redactValue,
	truncateText,
} from "#/shared-services/external-observability/external-call.redact";

describe("isSensitiveKey", () => {
	it("识别常见凭据键（含 camelCase / kebab / snake 形态）", () => {
		for (const key of [
			"authorization",
			"cookie",
			"x-api-key",
			"apiKey",
			"access_token",
			"clientSecret",
			"password",
			"signature",
		]) {
			expect(isSensitiveKey(key), key).toBe(true);
		}
	});

	it("复数与单数等价：access_tokens 打码；非凭据词不误伤", () => {
		expect(isSensitiveKey("access_tokens")).toBe(true);
		expect(isSensitiveKey("refreshToken")).toBe(true);
		// 有意过度打码：max_tokens 含 tokens 词也打码，安全优先
		expect(isSensitiveKey("max_tokens")).toBe(true);
		expect(isSensitiveKey("username")).toBe(false);
		expect(isSensitiveKey("operation")).toBe(false);
		expect(isSensitiveKey("durationMs")).toBe(false);
	});
});

describe("redactValue", () => {
	it("递归打码敏感键并保留结构", () => {
		const redacted = redactValue({
			user: "张三",
			password: "p@ss",
			nested: { accessToken: "abc", list: [{ secret: "s" }, { ok: 1 }] },
		}) as Record<string, unknown>;

		expect(redacted.user).toBe("张三");
		expect(redacted.password).toBe(REDACTED_MASK);
		const nested = redacted.nested as Record<string, unknown>;
		expect(nested.accessToken).toBe(REDACTED_MASK);
		expect((nested.list as Record<string, unknown>[])[0].secret).toBe(
			REDACTED_MASK,
		);
	});

	it("字符串内的 Bearer 令牌与 key=value 凭据被打码", () => {
		expect(redactValue("Bearer abc.def-123")).toBe(`Bearer ${REDACTED_MASK}`);
		expect(redactValue("https://x.test?a=1&token=abc")).toContain(
			`token=${REDACTED_MASK}`,
		);
	});

	it("循环引用以占位符终止，不抛错", () => {
		const a: Record<string, unknown> = { name: "a" };
		a.self = a;
		expect(() => redactValue(a)).not.toThrow();
	});

	it("空值与原始类型原样返回", () => {
		expect(redactValue(null)).toBeNull();
		expect(redactValue(undefined)).toBeUndefined();
		expect(redactValue(42)).toBe(42);
	});
});

describe("redactHeaders / redactUrl", () => {
	it("凭据类请求头整值打码，其余保留", () => {
		const headers = redactHeaders({
			Authorization: "Bearer secret",
			"X-Api-Key": "sk-1",
			"Content-Type": "application/json",
		});
		expect(headers?.Authorization).toBe(REDACTED_MASK);
		expect(headers?.["X-Api-Key"]).toBe(REDACTED_MASK);
		expect(headers?.["Content-Type"]).toBe("application/json");
		expect(redactHeaders(undefined)).toBeUndefined();
	});

	it("URL 的凭据类 query 与 userinfo 打码，其余参数保留", () => {
		const url = redactUrl("https://user:pass@api.test/path?sign=abc&page=2");
		expect(url).toContain("page=2");
		expect(url).not.toContain("sign=abc");
		expect(url).toContain(REDACTED_MASK);
	});

	it("非法 URL 退化为字符串脱敏，不抛错", () => {
		expect(() => redactUrl("/relative/path?token=abc")).not.toThrow();
		expect(redactUrl("/relative/path?token=abc")).toContain(REDACTED_MASK);
	});
});

describe("truncateText / payloadSize / capPayload", () => {
	it("超长文本截断并标注，空值返回 null", () => {
		const long = "x".repeat(20);
		expect(truncateText(long, 10)).toBe(`${"x".repeat(10)}…(truncated)`);
		expect(truncateText("short", 10)).toBe("short");
		expect(truncateText(null)).toBeNull();
	});

	it("字节数按 JSON 序列化估算", () => {
		expect(payloadSize("abc")).toBe(3);
		expect(payloadSize({ a: 1 })).toBeGreaterThan(0);
		expect(payloadSize(null)).toBe(0);
	});

	it("超过上限的载荷降级为预览并标记 truncated", () => {
		const small = capPayload({ a: 1 }, 100);
		expect(small.truncated).toBe(false);
		expect(small.value).toEqual({ a: 1 });

		const large = capPayload({ a: "x".repeat(500) }, 50);
		expect(large.truncated).toBe(true);
		expect(large.rawSize).toBeGreaterThan(50);
		expect((large.value as { truncated: boolean }).truncated).toBe(true);
	});

	it("重放载荷上限独立于快照上限", () => {
		const capped = capReplayPayload({ big: "y".repeat(20_000) });
		expect(capped.truncated).toBe(true);
	});
});
