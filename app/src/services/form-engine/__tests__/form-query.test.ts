/**
 * 实例查询测试：数据权限条件的 fail-closed 翻译与查询条件叠加
 *
 * 这里断言的是生成的 SQL 片段与参数——数据权限漏叠即越权，必须在条件层验证。
 */

import type { DataScopeCondition } from "@fsdx/form-engine/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { rows, whereArgs, countArgs, mockDb } = vi.hoisted(() => {
	const rows: unknown[][] = [];
	const whereArgs: unknown[] = [];
	const countArgs: unknown[] = [];

	const createChain = () => {
		const chain: Record<string, unknown> = {};
		for (const method of [
			"from",
			"where",
			"orderBy",
			"limit",
			"offset",
			"groupBy",
			"having",
		]) {
			chain[method] = vi.fn((arg?: unknown) => {
				if (method === "where") whereArgs.push(arg);
				return chain;
			});
		}
		Object.defineProperty(chain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve(rows.shift() ?? []).then(onFulfilled),
		});
		return chain;
	};

	const mockDb = {
		select: vi.fn(() => createChain()),
		$count: vi.fn((query: unknown) => {
			countArgs.push(query);
			return Promise.resolve(0);
		}),
	};

	return { rows, whereArgs, countArgs, mockDb };
});

vi.mock("#/db/index", () => ({ db: mockDb }));

import {
	dataScopeToSql,
	listFormInstances,
	listOwnInstances,
} from "#/services/form-engine/form-query.server";

/** 递归提取 drizzle SQL 对象的文本与绑定参数 */
function inspectSql(value: unknown): { text: string; params: unknown[] } {
	const texts: string[] = [];
	const params: unknown[] = [];
	const seen = new WeakSet<object>();
	const walk = (node: unknown): void => {
		if (Array.isArray(node)) {
			for (const item of node) walk(item);
			return;
		}
		if (node === null || typeof node !== "object") {
			if (typeof node === "string") texts.push(node);
			return;
		}
		if (seen.has(node)) return;
		seen.add(node);
		const obj = node as Record<string, unknown>;
		if (Array.isArray(obj.queryChunks)) {
			for (const chunk of obj.queryChunks) walk(chunk);
			return;
		}
		if (obj.type === "param") {
			params.push(obj.value);
			return;
		}
		if (Array.isArray(obj.value)) {
			for (const item of obj.value) {
				if (typeof item === "string") texts.push(item);
				else if (item === null || typeof item !== "object") params.push(item);
				else walk(item);
			}
			return;
		}
		if ("value" in obj && obj.value !== null && typeof obj.value !== "object") {
			// StringChunk 的文本与 Param 的绑定值都放在 value 上，两者都收集
			if (typeof obj.value === "string") texts.push(obj.value);
			params.push(obj.value);
			return;
		}
		for (const item of Object.values(obj)) walk(item);
	};
	walk(value);
	return { text: texts.join(" ").replace(/\s+/g, " ").toLowerCase(), params };
}

describe("dataScopeToSql", () => {
	it("范围 all 不加限制", () => {
		const { text } = inspectSql(
			dataScopeToSql({ kind: "all", clauses: [] } as DataScopeCondition),
		);
		expect(text).toBe("true");
	});

	it("无任何子句时 fail-closed", () => {
		const { text } = inspectSql(
			dataScopeToSql({ kind: "anyOf", clauses: [] } as DataScopeCondition),
		);
		expect(text).toBe("false");
	});

	it("部门集合为空视为无人可见", () => {
		const { text } = inspectSql(
			dataScopeToSql({
				kind: "anyOf",
				clauses: [{ kind: "submitterDept", deptIds: [] }],
			} as DataScopeCondition),
		);
		expect(text).toContain("false");
	});

	it("本人提交按 submitter_id 过滤", () => {
		const { text, params } = inspectSql(
			dataScopeToSql({
				kind: "anyOf",
				clauses: [{ kind: "submitter", userId: "u1" }],
			} as DataScopeCondition),
		);
		expect(text).toContain("submitter_id");
		expect(params).toContain("u1");
	});
});

describe("listFormInstances", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		rows.length = 0;
		whereArgs.length = 0;
		countArgs.length = 0;
	});

	it("空数据范围必须让查询无结果（不得退化为全量）", async () => {
		rows.push([{ id: "inst-1" }]);

		const result = await listFormInstances({
			definitionId: "def-1",
			dataScope: { kind: "anyOf", clauses: [] } as DataScopeCondition,
		});

		const { text, params } = inspectSql(whereArgs[0]);
		expect(text).toContain("false");
		expect(text).toContain("definition_id");
		expect(text).toContain("submitted");
		expect(params).toContain("def-1");
		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(0);
	});

	it("全量范围不加权限谓词", async () => {
		rows.push([]);

		await listFormInstances({
			definitionId: "def-1",
			dataScope: { kind: "all", clauses: [] } as DataScopeCondition,
		});

		const { text } = inspectSql(whereArgs[0]);
		expect(text).not.toContain("false");
		expect(text).toContain("definition_id");
	});
});

describe("listOwnInstances", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		rows.length = 0;
		whereArgs.length = 0;
		countArgs.length = 0;
	});

	it("只按提交人过滤且不限制状态（含草稿）", async () => {
		rows.push([]);

		await listOwnInstances({ submitterId: "u1" });

		const { text, params } = inspectSql(whereArgs[0]);
		expect(text).toContain("submitter_id");
		expect(text).not.toContain("= 'submitted'");
		expect(params).toContain("u1");
	});
});
