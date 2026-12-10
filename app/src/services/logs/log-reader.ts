/**
 * 日志读取模块：管理端查询和搜索日志文件
 */
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { logger } from "#/shared-services/logger";
import { iterateLogLines } from "./log-parse";

export function getLogDir(): string {
	return resolve(process.env.STORAGE_DIR || ".tmp", "logs");
}

/** 日志条目 */
export interface LogEntry {
	/** 条目标识（`<日期>.log:<行号>`）：同一毫秒同内容的重复行也能区分，供列表稳定 key 使用 */
	id?: string;
	timestamp: string;
	level: string;
	message: string;
	[key: string]: unknown;
}

/** 日志查询参数 */
export interface LogQuery {
	/** 开始日期 (YYYY-MM-DD) */
	startDate?: string;
	/** 结束日期 (YYYY-MM-DD) */
	endDate?: string;
	/** 关键词搜索 */
	keyword?: string;
	/** 日志级别筛选 */
	level?: string;
	/** 页码（从 1 开始） */
	page?: number;
	/** 每页条数 */
	pageSize?: number;
}

/** 日志查询结果 */
export interface LogQueryResult {
	entries: LogEntry[];
	total: number;
	page: number;
	pageSize: number;
}

/**
 * 列出日期范围内的日志文件，按日期倒序
 * 供日志查询与日志分析共用，避免各自重复实现文件枚举
 */
export function listLogFiles(startDate?: string, endDate?: string): string[] {
	if (!existsSync(getLogDir())) return [];
	return readdirSync(getLogDir())
		.filter(
			(f) => f.endsWith(".log") && isFileInDateRange(f, startDate, endDate),
		)
		.sort()
		.reverse();
}

/**
 * 检查日志文件是否在指定日期范围内
 */
function isFileInDateRange(
	filename: string,
	startDate?: string,
	endDate?: string,
): boolean {
	const dateStr = filename.replace(".log", "");
	if (startDate && dateStr < startDate) return false;
	if (endDate && dateStr > endDate) return false;
	return true;
}

/**
 * 读取日志文件全部有效行（基于流式迭代物化，供查询/下载使用）
 */
async function readLogLines(filePath: string): Promise<string[]> {
	const lines: string[] = [];
	for await (const line of iterateLogLines(filePath)) {
		lines.push(line);
	}
	return lines;
}

/**
 * 解析 pino JSON 日志行
 */
function parseLogLine(line: string): LogEntry | null {
	try {
		return JSON.parse(line) as LogEntry;
	} catch {
		// 非 JSON 行（如 pino 写入不完整），跳过
		return null;
	}
}

export async function queryLogs(query: LogQuery = {}): Promise<LogQueryResult> {
	const { startDate, endDate, keyword, level, page = 1, pageSize = 20 } = query;

	const logFiles = listLogFiles(startDate, endDate);

	const allEntries: LogEntry[] = [];

	for (const file of logFiles) {
		const lines = await readLogLines(resolve(getLogDir(), file));
		for (const [i, line] of lines.entries()) {
			let entry = parseLogLine(line);
			if (!entry) {
				entry = {
					level: "error",
					timestamp: "解析失败",
					message: line,
				} as LogEntry;
			}
			if (level && entry.level !== level) continue;
			if (
				keyword &&
				!JSON.stringify(entry).toLowerCase().includes(keyword.toLowerCase())
			) {
				continue;
			}
			// id 在筛选之后附加：否则关键词搜索会命中标识本身（如搜 "log" 命中所有行）
			allEntries.push({ ...entry, id: `${file}:${i + 1}` });
		}
	}

	// 按时间倒序
	allEntries.sort((a, b) => {
		const ta = a.time ?? a.timestamp ?? "";
		const tb = b.time ?? b.timestamp ?? "";
		return String(tb).localeCompare(String(ta));
	});

	const total = allEntries.length;
	const start = (page - 1) * pageSize;
	const entries = allEntries.slice(start, start + pageSize);

	return { entries, total, page, pageSize };
}

/**
 * 读取指定日期的日志文件完整内容
 */
export async function readLogFileContent(date: string): Promise<string | null> {
	// 日志文件按 YYYY-MM-DD 命名；先校验格式，避免 `../` 经 resolve 穿越到其它目录
	if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;

	const logPath = resolve(getLogDir(), `${date}.log`);
	if (!existsSync(logPath)) return null;
	try {
		const lines = await readLogLines(logPath);
		return lines.join("\n");
	} catch (err) {
		logger.error({ err, date }, "[log-reader] 读取日志文件失败");
		return null;
	}
}

/**
 * 获取可用的日志日期列表
 */
export function getLogDates(): string[] {
	return listLogFiles().map((f) => f.replace(".log", ""));
}
