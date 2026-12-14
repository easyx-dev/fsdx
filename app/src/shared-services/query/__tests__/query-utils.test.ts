/**
 * 通用查询工具测试：软删除条件、分页、排序、分页执行
 */

import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { extractSqlText } from "#/test-utils/sql-text";
import {
	buildSortClause,
	DEFAULT_PAGE,
	DEFAULT_PAGE_SIZE,
	executePaginatedQuery,
	jsonbArrayContains,
	matchAnyJsonbArrayValue,
	notDeleted,
	paginationOffset,
} from "../query-utils.server";

/** 递归收集 drizzle SQL 模板里的文本片段（StringChunk），即真正拼进 SQL 的字面量 */
function collectStringChunks(node: unknown): string {
	const out: string[] = [];
	const seen = new WeakSet<object>();
	const walk = (current: unknown): void => {
		if (Array.isArray(current)) {
			for (const item of current) walk(item);
			return;
		}
		if (current === null || typeof current !== "object") return;
		if (seen.has(current)) return;
		seen.add(current);
		const obj = current as { value?: unknown; queryChunks?: unknown[] };
		if (obj.constructor?.name === "StringChunk") {
			out.push(String(obj.value ?? ""));
			return;
		}
		if (Array.isArray(obj.queryChunks)) {
			for (const chunk of obj.queryChunks) walk(chunk);
		}
	};
	walk(node);
	return out.join("");
}

describe("DEFAULT_PAGE", () => {
	it("默认第一页为 1", () => {
		expect(DEFAULT_PAGE).toBe(1);
	});
});

describe("DEFAULT_PAGE_SIZE", () => {
	it("默认每页 20 条", () => {
		expect(DEFAULT_PAGE_SIZE).toBe(20);
	});
});

describe("paginationOffset", () => {
	it("第 1 页偏移量为 0", () => {
		expect(paginationOffset(1, 20)).toBe(0);
	});

	it("第 2 页偏移量为 20", () => {
		expect(paginationOffset(2, 20)).toBe(20);
	});

	it("第 3 页每页 10 条偏移量为 20", () => {
		expect(paginationOffset(3, 10)).toBe(20);
	});

	it("第 1 页每页 50 条偏移量为 0", () => {
		expect(paginationOffset(1, 50)).toBe(0);
	});
});

describe("notDeleted", () => {
	it("生成 is null 的软删除条件", () => {
		const result = notDeleted(sql`deleted_at`);
		const s = extractSqlText(result);
		expect(s).toContain("deleted_at");
		expect(s).toContain("is null");
	});
});

describe("buildSortClause", () => {
	const fieldMap = {
		createdAt: sql`created_at`,
		updatedAt: sql`updated_at`,
	};

	it("未指定 sortField 时使用默认字段降序", () => {
		const result = buildSortClause(fieldMap, undefined, undefined, "createdAt");
		const s = extractSqlText(result);
		expect(s).toContain("created_at");
		expect(s).toContain("desc");
	});

	it("指定升序排序", () => {
		const result = buildSortClause(
			fieldMap,
			"createdAt",
			"ascend",
			"createdAt",
		);
		const s = extractSqlText(result);
		expect(s).toContain("created_at");
		expect(s).toContain("asc");
	});

	it("指定降序排序并映射到对应字段", () => {
		const result = buildSortClause(
			fieldMap,
			"updatedAt",
			"descend",
			"createdAt",
		);
		const s = extractSqlText(result);
		expect(s).toContain("updated_at");
		expect(s).toContain("desc");
	});

	it("非法 sortField 回退到默认字段，防止注入", () => {
		const result = buildSortClause(
			fieldMap,
			"injectedField;DROP TABLE x",
			"ascend",
			"createdAt",
		);
		const s = extractSqlText(result);
		expect(s).toContain("created_at");
		expect(s).not.toContain("injectedfield");
		expect(s).toContain("asc");
	});
});

describe("executePaginatedQuery", () => {
	it("并行执行数据和计数查询并返回分页结构", async () => {
		const result = await executePaginatedQuery(
			Promise.resolve(["a", "b", "c"]),
			Promise.resolve(100),
			1,
			20,
		);

		expect(result.records).toEqual(["a", "b", "c"]);
		expect(result.total).toBe(100);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("空数组返回正确分页结构", async () => {
		const result = await executePaginatedQuery(
			Promise.resolve([]),
			Promise.resolve(0),
			2,
			10,
		);

		expect(result.records).toEqual([]);
		expect(result.total).toBe(0);
		expect(result.page).toBe(2);
		expect(result.pageSize).toBe(10);
	});
});

describe("jsonbArrayContains", () => {
	const column = sql`role_ids`;

	it("生成 jsonb 包含判据（@> 与 ::jsonb 转型）", () => {
		const s = extractSqlText(jsonbArrayContains(column, "v-1"));
		expect(s).toContain("role_ids");
		expect(s).toContain("@>");
		expect(s).toContain("::jsonb");
	});

	it("待匹配值序列化为单元素 JSON 数组", () => {
		const s = extractSqlText(jsonbArrayContains(column, "v-1"));
		expect(s).toContain(JSON.stringify(["v-1"]));
	});

	it("值走参数位绑定而非拼接进 SQL 文本", () => {
		const value = "x' OR 1=1 --";
		const cond = jsonbArrayContains(column, value) as unknown as {
			queryChunks: unknown[];
		};

		// JSON 序列化结果作为纯字符串留在模板里，由 drizzle 在建查询时按绑定参数处理
		expect(cond.queryChunks).toContain(JSON.stringify([value]));

		// 拼进 SQL 文本片段的只有列名、运算符与转型，值本身不出现
		const sqlText = collectStringChunks(cond);
		expect(sqlText).toBe("role_ids @> ::jsonb");
		expect(sqlText).not.toContain("or 1=1");
	});

	it("不同类型的 id 值各自序列化", () => {
		expect(extractSqlText(jsonbArrayContains(column, "abc"))).toContain(
			'["abc"]',
		);
		expect(extractSqlText(jsonbArrayContains(column, ""))).toContain('[""]');
	});
});

describe("matchAnyJsonbArrayValue", () => {
	const column = sql`role_ids`;

	it("多个值用 or 组合，全部值都进入条件", () => {
		const result = matchAnyJsonbArrayValue(column, ["r-1", "r-2"]);
		expect(result).toBeDefined();
		const s = extractSqlText(result);
		expect(s).toContain("or");
		expect(s).toContain(JSON.stringify(["r-1"]));
		expect(s).toContain(JSON.stringify(["r-2"]));
	});

	it("单个值也生成包含判据", () => {
		const s = extractSqlText(matchAnyJsonbArrayValue(column, ["r-1"]));
		expect(s).toContain("@>");
		expect(s).toContain(JSON.stringify(["r-1"]));
	});

	it("空数组返回 undefined（即不过滤）", () => {
		expect(matchAnyJsonbArrayValue(column, [])).toBeUndefined();
	});

	it("undefined 返回 undefined（即不过滤）", () => {
		expect(matchAnyJsonbArrayValue(column, undefined)).toBeUndefined();
	});
});
