/**
 * 客户端 IP 提取测试：头优先级、XFF 取最后一段、取不到时的降级告警节流
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetRequestHeader, mockLoggerWarn } = vi.hoisted(() => ({
	mockGetRequestHeader: vi.fn(),
	mockLoggerWarn: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({
	getRequestHeader: mockGetRequestHeader,
}));
vi.mock("#/shared-services/logger", () => ({
	logger: {
		warn: mockLoggerWarn,
		error: vi.fn(),
		info: vi.fn(),
		debug: vi.fn(),
	},
}));

import {
	getClientIp,
	resetClientIpWarnThrottle,
} from "#/utils/request-ip.server";

/** 按头名返回对应值，未给出的头视为缺失 */
function withHeaders(headers: Record<string, string | undefined>): void {
	mockGetRequestHeader.mockImplementation(
		(name: string) => headers[name] ?? undefined,
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	resetClientIpWarnThrottle();
	withHeaders({});
});

describe("getClientIp", () => {
	it("优先取 X-Real-IP（反代覆写的权威值）", () => {
		withHeaders({
			"x-real-ip": " 203.0.113.7 ",
			"x-forwarded-for": "1.2.3.4, 203.0.113.8",
		});

		expect(getClientIp()).toBe("203.0.113.7");
	});

	it("缺 X-Real-IP 时取 X-Forwarded-For 最后一段（首段是客户端可伪造的原值）", () => {
		withHeaders({ "x-forwarded-for": "1.2.3.4, 203.0.113.8" });

		expect(getClientIp()).toBe("203.0.113.8");
	});

	it("X-Forwarded-For 只有一段时即该段", () => {
		withHeaders({ "x-forwarded-for": "203.0.113.9" });

		expect(getClientIp()).toBe("203.0.113.9");
	});

	it("两个头都缺失时返回 undefined 并告警（限流降级不静默）", () => {
		expect(getClientIp()).toBeUndefined();
		expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
	});

	it("降级告警按间隔节流，不逐请求刷日志", () => {
		getClientIp();
		getClientIp();
		getClientIp();

		expect(mockLoggerWarn).toHaveBeenCalledTimes(1);
	});
});
