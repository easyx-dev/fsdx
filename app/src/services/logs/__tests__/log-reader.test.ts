/**
 * 日志读取模块测试：真实文件系统验证过滤、分页、非 JSON 行兜底与日期读取
 */

import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import {
	getLogDates,
	getLogDir,
	listLogFiles,
	queryLogs,
	readLogFileContent,
} from "../log-reader";

let storageDir: string;

beforeAll(async () => {
	storageDir = join(tmpdir(), `log-reader-test-${Date.now()}`);
	process.env.STORAGE_DIR = storageDir;
	await mkdir(join(storageDir, "logs"), { recursive: true });

	await writeFile(
		join(storageDir, "logs", "2026-01-01.log"),
		[
			JSON.stringify({
				level: "info",
				time: "2026-01-01T00:00:00.000Z",
				message: "第一条日志",
			}),
			JSON.stringify({
				level: "error",
				time: "2026-01-01T00:01:00.000Z",
				message: "发生错误",
			}),
			"这是一行非 JSON 内容",
		].join("\n"),
	);

	await writeFile(
		join(storageDir, "logs", "2026-01-02.log"),
		JSON.stringify({
			level: "info",
			time: "2026-01-02T00:00:00.000Z",
			message: "第二天的日志",
		}),
	);
});

afterAll(async () => {
	await rm(storageDir, { recursive: true, force: true });
});

beforeEach(() => vi.clearAllMocks());

describe("queryLogs", () => {
	it("返回全部条目，非 JSON 行兜底为 error 级别", async () => {
		const result = await queryLogs();

		// 3 条 JSON + 1 条非 JSON 兜底
		expect(result.total).toBe(4);
		expect(result.entries).toHaveLength(4);
	});

	it("按时间倒序排列", async () => {
		const result = await queryLogs();

		// 过滤非 JSON 兜底条目后，时间应严格倒序
		const times = result.entries
			.filter((e) => e.time)
			.map((e) => e.time as string);
		expect(times).toEqual([
			"2026-01-02T00:00:00.000Z",
			"2026-01-01T00:01:00.000Z",
			"2026-01-01T00:00:00.000Z",
		]);
	});

	it("按级别筛选", async () => {
		const result = await queryLogs({ level: "error" });

		// JSON error + 非 JSON 兜底（level 为 error）
		expect(result.total).toBe(2);
		for (const entry of result.entries) {
			expect(entry.level).toBe("error");
		}
	});

	it("按关键词筛选", async () => {
		const result = await queryLogs({ keyword: "第二天" });

		expect(result.total).toBe(1);
		expect(result.entries[0].message).toBe("第二天的日志");
	});

	it("按日期范围筛选文件", async () => {
		const result = await queryLogs({
			startDate: "2026-01-02",
			endDate: "2026-01-02",
		});

		expect(result.total).toBe(1);
		expect(result.entries[0].message).toBe("第二天的日志");
	});

	it("分页截取条目", async () => {
		const result = await queryLogs({ page: 1, pageSize: 2 });

		expect(result.entries).toHaveLength(2);
		expect(result.total).toBe(4);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(2);
	});
});

describe("readLogFileContent", () => {
	it("读取指定日期日志内容", async () => {
		const content = await readLogFileContent("2026-01-01");

		expect(content).not.toBeNull();
		expect(content).toContain("第一条日志");
	});

	it("不存在的日期返回 null", async () => {
		const content = await readLogFileContent("2025-01-01");
		expect(content).toBeNull();
	});
});

describe("getLogDates", () => {
	it("返回可用日志日期并按日期倒序", () => {
		const dates = getLogDates();

		expect(dates).toEqual(["2026-01-02", "2026-01-01"]);
	});
});

describe("getLogDir", () => {
	it("返回 STORAGE_DIR 下的 logs 子目录", () => {
		expect(getLogDir()).toBe(join(storageDir, "logs"));
	});

	it("未配置 STORAGE_DIR 时回落到 .tmp/logs", () => {
		const previous = process.env.STORAGE_DIR;
		delete process.env.STORAGE_DIR;
		try {
			expect(getLogDir()).toBe(join(process.cwd(), ".tmp", "logs"));
		} finally {
			process.env.STORAGE_DIR = previous;
		}
	});
});

describe("listLogFiles", () => {
	it("列出全部日志文件并按日期倒序", () => {
		expect(listLogFiles()).toEqual(["2026-01-02.log", "2026-01-01.log"]);
	});

	it("startDate 过滤掉更早的文件", () => {
		expect(listLogFiles("2026-01-02")).toEqual(["2026-01-02.log"]);
	});

	it("endDate 过滤掉更晚的文件", () => {
		expect(listLogFiles(undefined, "2026-01-01")).toEqual(["2026-01-01.log"]);
	});

	it("起止日期相同只保留当天", () => {
		expect(listLogFiles("2026-01-01", "2026-01-01")).toEqual([
			"2026-01-01.log",
		]);
	});

	it("范围之外返回空数组", () => {
		expect(listLogFiles("2027-01-01", "2027-12-31")).toEqual([]);
	});

	it("忽略非 .log 文件", async () => {
		await writeFile(join(storageDir, "logs", "notes.txt"), "无关文件");
		try {
			expect(listLogFiles()).not.toContain("notes.txt");
		} finally {
			await rm(join(storageDir, "logs", "notes.txt"), { force: true });
		}
	});

	it("日志目录不存在时返回空数组", () => {
		const previous = process.env.STORAGE_DIR;
		process.env.STORAGE_DIR = join(
			tmpdir(),
			`log-reader-missing-${Date.now()}`,
		);
		try {
			expect(listLogFiles()).toEqual([]);
		} finally {
			process.env.STORAGE_DIR = previous;
		}
	});
});
