/**
 * 表单版本生命周期测试：单草稿 / 发布固化为版本 / 版本切换载入草稿
 *
 * 通过队列化 select 与事务 mock 验证「保存草稿不改线上、发布才升版本」的核心不变量。
 */

import type { FormSchema } from "@fsdx/form-engine/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, insertCalls, updateCalls, deleteCalls, mockDb, mockTx } =
	vi.hoisted(() => {
		const selectQueue: unknown[][] = [];
		const insertCalls: Array<{ table: unknown; values: unknown }> = [];
		const updateCalls: Array<{ table: unknown; values: unknown }> = [];
		const deleteCalls: unknown[] = [];

		const createChain = () => {
			const chain: Record<string, unknown> = {};
			for (const method of [
				"from",
				"leftJoin",
				"innerJoin",
				"where",
				"limit",
				"orderBy",
			]) {
				chain[method] = vi.fn(() => chain);
			}
			Object.defineProperty(chain, "then", {
				value: (onFulfilled: (value: unknown) => unknown) =>
					Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
			});
			return chain;
		};

		const createInsert = (table: unknown) => ({
			values: (values: unknown) => {
				insertCalls.push({ table, values });
				return {
					returning: vi.fn(async () => [{ id: "version-new" }]),
					onConflictDoUpdate: vi.fn(async () => undefined),
				};
			},
		});
		const createUpdate = (table: unknown) => ({
			set: (values: unknown) => {
				updateCalls.push({ table, values });
				return { where: vi.fn(async () => undefined) };
			},
		});
		const createDelete = (table: unknown) => ({
			where: vi.fn(async () => deleteCalls.push(table)),
		});
		const mockTx = {
			select: vi.fn(() => createChain()),
			insert: vi.fn((table: unknown) => createInsert(table)),
			update: vi.fn((table: unknown) => createUpdate(table)),
			delete: vi.fn((table: unknown) => createDelete(table)),
		};
		return {
			selectQueue,
			insertCalls,
			updateCalls,
			deleteCalls,
			mockDb: {
				select: vi.fn(() => createChain()),
				insert: vi.fn((table: unknown) => createInsert(table)),
				update: vi.fn((table: unknown) => createUpdate(table)),
				delete: vi.fn((table: unknown) => createDelete(table)),
			},
			mockTx,
		};
	});

vi.mock("#/db/index", () => ({
	db: mockDb,
	withTransaction: async (
		fn: (tx: typeof mockTx) => Promise<unknown>,
	): Promise<unknown> => fn(mockTx),
}));
vi.mock("#/services/form-engine/form-permission.server", () => ({
	clearFormDataScopeCache: vi.fn(),
}));

import {
	formDefinition,
	formDefinitionDraft,
	formDefinitionVersion,
} from "#/db/schema";
import {
	publishFormDefinition,
	saveFormDraft,
	switchFormDefinitionVersion,
	unpublishFormDefinition,
} from "#/services/form-engine/form-version.server";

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
	publishedVersionId: "22222222-2222-4222-8222-222222222222",
	isPublished: true,
	sortOrder: 0,
	createdAt: new Date("2026-01-01"),
	updatedAt: new Date("2026-01-01"),
};

const PUBLISHED = {
	id: META.publishedVersionId,
	version: 2,
	schema: SCHEMA,
	source: "manual" as const,
	aiPrompt: null,
	createdBy: null,
	createdAt: new Date("2026-01-01"),
};

const DRAFT_SCHEMA: FormSchema = {
	...SCHEMA,
	title: "草稿版",
	fields: [...SCHEMA.fields, { key: "remark", type: "text", label: "备注" }],
};

const DRAFT = {
	id: "33333333-3333-4333-8333-333333333333",
	version: 3,
	baseVersion: 2,
	schema: DRAFT_SCHEMA,
	source: "manual" as const,
	aiPrompt: null,
	updatedBy: null,
	updatedAt: new Date("2026-01-02"),
	createdAt: new Date("2026-01-02"),
};

/** 一次 getFormDefinition 需要 meta / published / draft 三次 select */
function queueDefinition(
	meta: typeof META | null,
	published: typeof PUBLISHED | null,
	draft: typeof DRAFT | null,
) {
	selectQueue.push(
		meta ? [meta] : [],
		published ? [published] : [],
		draft ? [draft] : [],
	);
}

describe("form definition lifecycle", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		insertCalls.length = 0;
		updateCalls.length = 0;
		deleteCalls.length = 0;
	});

	it("保存草稿不升版本、不改发布 schema", async () => {
		queueDefinition(META, PUBLISHED, null);
		queueDefinition(META, PUBLISHED, DRAFT);

		const record = await saveFormDraft(
			{ id: META.id, schema: SCHEMA },
			"user-1",
		);

		expect(record.version).toBe(2);
		expect(record.draft?.version).toBe(3);
		const draftInsert = insertCalls.find(
			(call) => call.table === formDefinitionDraft,
		);
		expect(draftInsert?.values).toMatchObject({ version: 3, baseVersion: 2 });
		expect(
			insertCalls.some((call) => call.table === formDefinitionVersion),
		).toBe(false);
		expect(updateCalls.some((call) => call.table === formDefinitionDraft)).toBe(
			false,
		);
	});

	it("发布把草稿固化为版本、更新发布指针并删除草稿", async () => {
		queueDefinition(META, PUBLISHED, DRAFT);
		selectQueue.push([]); // loadSchemaResolver
		queueDefinition(
			META,
			{ ...PUBLISHED, id: "version-new", version: 3 },
			null,
		);

		const record = await publishFormDefinition({ id: META.id }, "user-1");

		expect(record.version).toBe(3);
		const versionInsert = insertCalls.find(
			(call) => call.table === formDefinitionVersion,
		);
		expect(versionInsert?.values).toMatchObject({
			version: 3,
			schema: DRAFT_SCHEMA,
			source: "manual",
		});
		expect(
			updateCalls.some(
				(call) =>
					call.table === formDefinition &&
					(call.values as { publishedVersionId?: string })
						.publishedVersionId === "version-new",
			),
		).toBe(true);
		expect(deleteCalls).toContain(formDefinitionDraft);
	});

	it("版本切换把目标版本写入草稿，不改线上", async () => {
		queueDefinition(META, PUBLISHED, null);
		selectQueue.push([{ version: 1, schema: { ...SCHEMA, title: "旧版" } }]); // 目标版本
		queueDefinition(META, PUBLISHED, {
			...DRAFT,
			version: 3,
			baseVersion: 1,
			schema: { ...SCHEMA, title: "旧版" },
		});

		const record = await switchFormDefinitionVersion(
			{ id: META.id, version: 1 },
			"user-1",
		);

		expect(record.version).toBe(2);
		expect(record.draft?.baseVersion).toBe(1);
		const draftInsert = insertCalls.find(
			(call) => call.table === formDefinitionDraft,
		);
		expect(draftInsert?.values).toMatchObject({
			version: 3,
			baseVersion: 1,
			schema: { title: "旧版" },
			source: "manual",
		});
		expect(
			insertCalls.some((call) => call.table === formDefinitionVersion),
		).toBe(false);
		expect(updateCalls).toHaveLength(1);
	});

	it("unpublish 只改可见性，不动版本与草稿", async () => {
		queueDefinition(META, PUBLISHED, DRAFT);
		queueDefinition({ ...META, isPublished: false }, PUBLISHED, DRAFT);

		const record = await unpublishFormDefinition(META.id);

		expect(record.isPublished).toBe(false);
		expect(insertCalls).toHaveLength(0);
		expect(deleteCalls).toHaveLength(0);
	});
});
