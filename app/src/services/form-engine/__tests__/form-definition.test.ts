/**
 * 表单定义聚合读写测试：新建落草稿 / 删除保护 / 未发布不可见
 *
 * 生命周期（保存草稿 / 发布 / 切换）在 form-version.test.ts 覆盖。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	selectQueue,
	insertCalls,
	deleteCalls,
	mockDb,
	mockTx,
	setInstanceCount,
} = vi.hoisted(() => {
	const selectQueue: unknown[][] = [];
	const insertCalls: Array<{ table: unknown; values: unknown }> = [];
	const deleteCalls: unknown[] = [];
	let instanceCount = 0;

	const createChain = () => {
		const chain: Record<string, unknown> = {};
		for (const method of [
			"from",
			"leftJoin",
			"innerJoin",
			"where",
			"limit",
			"orderBy",
			"offset",
		]) {
			chain[method] = vi.fn(() => chain);
		}
		Object.defineProperty(chain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
		});
		return chain;
	};

	const mockDb = {
		select: vi.fn(() => createChain()),
		insert: vi.fn((table: unknown) => ({
			values: (values: unknown) => {
				insertCalls.push({ table, values });
				return {
					returning: vi.fn(async () => [{ id: "definition-id" }]),
				};
			},
		})),
		update: vi.fn(() => ({
			set: vi.fn(() => ({ where: vi.fn(async () => undefined) })),
		})),
		delete: vi.fn((table: unknown) => {
			deleteCalls.push(table);
			return { where: vi.fn(async () => undefined) };
		}),
		$count: vi.fn(async () => instanceCount),
	};

	const mockTx = {
		select: vi.fn(() => createChain()),
		insert: mockDb.insert,
		update: mockDb.update,
		delete: mockDb.delete,
	};

	return {
		selectQueue,
		insertCalls,
		deleteCalls,
		mockDb,
		mockTx,
		setInstanceCount: (next: number) => {
			instanceCount = next;
		},
	};
});

vi.mock("#/db/index", () => ({
	db: mockDb,
	withTransaction: async (
		fn: (tx: typeof mockTx) => Promise<unknown>,
	): Promise<unknown> => fn(mockTx),
}));

import { formDefinition, formDefinitionDraft } from "#/db/schema";
import {
	createFormDefinition,
	deleteFormDefinition,
	getFormDefinition,
	getPublishedFormDefinition,
} from "#/services/form-engine/form-definition.server";

const SCHEMA: FormSchema = {
	version: 1,
	title: "报销单",
	fields: [{ key: "title", type: "text", label: "标题" }],
};

const META = {
	id: "11111111-1111-4111-8111-111111111111",
	code: "expense",
	name: "报销单",
	description: null,
	publishedVersionId: null,
	isPublished: false,
	sortOrder: 0,
	createdAt: new Date("2026-01-01"),
	updatedAt: new Date("2026-01-01"),
};

const DRAFT = {
	id: "33333333-3333-4333-8333-333333333333",
	version: 1,
	baseVersion: 0,
	schema: SCHEMA,
	source: "manual" as const,
	aiPrompt: null,
	updatedBy: null,
	updatedAt: new Date("2026-01-01"),
	createdAt: new Date("2026-01-01"),
};

/** 一次 getFormDefinition：meta →（有发布指针时）发布版本 → 草稿 */
function queueDefinition(
	meta: typeof META | null,
	published: null,
	draft: typeof DRAFT | null,
) {
	selectQueue.push(meta ? [meta] : []);
	if (meta?.publishedVersionId) selectQueue.push(published ? [published] : []);
	selectQueue.push(draft ? [draft] : []);
}

describe("form definition", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		insertCalls.length = 0;
		deleteCalls.length = 0;
		setInstanceCount(0);
	});

	it("createFormDefinition 只落元数据 + 草稿 v1，不发版本", async () => {
		selectQueue.push([], []); // 编码可用 + lint resolver
		queueDefinition({ ...META, id: "definition-id" }, null, DRAFT);

		const record = await createFormDefinition(
			{ code: "expense", name: "报销单", schema: SCHEMA },
			"user-1",
		);

		expect(record.version).toBe(0);
		expect(record.draft?.version).toBe(1);
		expect(
			insertCalls.find((call) => call.table === formDefinitionDraft)?.values,
		).toMatchObject({ version: 1, baseVersion: 0, schema: SCHEMA });
	});

	it("getFormDefinition 对已删除/缺失定义返回 null", async () => {
		selectQueue.push([]);
		await expect(getFormDefinition(META.id)).resolves.toBeNull();
	});

	it("deleteFormDefinition 存在未删除实例时拒绝删除", async () => {
		queueDefinition(META, null, DRAFT);
		setInstanceCount(2);

		await expect(deleteFormDefinition(META.id)).rejects.toThrow(
			"仍有 2 条数据",
		);
		expect(deleteCalls).toHaveLength(0);
	});

	it("deleteFormDefinition 无实例时清理草稿并软删定义", async () => {
		queueDefinition(META, null, DRAFT);

		await expect(deleteFormDefinition(META.id)).resolves.toBe(true);
		expect(deleteCalls).toContain(formDefinitionDraft);
		expect(mockDb.update).toHaveBeenCalledWith(formDefinition);
	});

	it("getPublishedFormDefinition 未发布的定义视为不存在", async () => {
		queueDefinition(META, null, DRAFT);
		await expect(getPublishedFormDefinition(META.id)).resolves.toBeNull();
	});
});
