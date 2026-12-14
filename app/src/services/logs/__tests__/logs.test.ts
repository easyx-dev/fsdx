/**
 * 日志查询模块测试：委托 lib 层 + 序列化转换
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../log-reader", () => ({
	queryLogs: vi.fn(),
	getLogDates: vi.fn(),
	readLogFileContent: vi.fn(),
}));

import {
	getLogDates,
	getLogRawContent,
	searchLogs,
} from "#/services/logs/logs.server";
import {
	queryLogs,
	getLogDates as readLogDates,
	readLogFileContent,
} from "../log-reader";

describe("searchLogs", () => {
	beforeEach(() => vi.clearAllMocks());
	it("委托 queryLogs 并序列化", async () => {
		const mockQueryLogs = vi.mocked(queryLogs);
		mockQueryLogs.mockResolvedValue({
			entries: [{ level: "info", message: "test", timestamp: "2026-01-01" }],
			total: 1,
			page: 1,
			pageSize: 20,
		});
		const result = await searchLogs({ keyword: "test" });
		expect(result.entries).toHaveLength(1);
		expect(result.entries[0].level).toBe("info");
		expect(result.entries[0].message).toBe("test");
		expect(result.total).toBe(1);
		expect(mockQueryLogs).toHaveBeenCalledWith({ keyword: "test" });
	});
	it("空参数委托传递", async () => {
		const mockQueryLogs = vi.mocked(queryLogs);
		mockQueryLogs.mockResolvedValue({
			entries: [],
			total: 0,
			page: 1,
			pageSize: 20,
		});

		await searchLogs();
		expect(mockQueryLogs).toHaveBeenCalledWith({});
	});
});

describe("getLogRawContent", () => {
	beforeEach(() => vi.clearAllMocks());

	it("委托 readLogFileContent 返回原始内容", async () => {
		vi.mocked(readLogFileContent).mockResolvedValue("原始日志行");

		expect(await getLogRawContent("2026-01-01")).toBe("原始日志行");
		expect(readLogFileContent).toHaveBeenCalledWith("2026-01-01");
	});

	it("文件不存在时透传 null", async () => {
		vi.mocked(readLogFileContent).mockResolvedValue(null);

		expect(await getLogRawContent("2025-01-01")).toBeNull();
	});
});

describe("getLogDates（Server Function 安全包装）", () => {
	beforeEach(() => vi.clearAllMocks());

	it("委托 log-reader 的日期列表", async () => {
		vi.mocked(readLogDates).mockResolvedValue(["2026-01-02", "2026-01-01"]);

		expect(await getLogDates()).toEqual(["2026-01-02", "2026-01-01"]);
	});

	it("无日志文件时返回空数组", async () => {
		vi.mocked(readLogDates).mockResolvedValue([]);

		expect(await getLogDates()).toEqual([]);
	});
});
