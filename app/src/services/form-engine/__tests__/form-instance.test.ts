/**
 * 表单实例写入测试：提交唯一入口（取号 / 快照 / 修订 / 钩子）、校验拒绝、草稿归属
 */

import type { FormSchema, JsonValue } from "@fsdx/form-engine/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	selectQueue,
	insertCalls,
	updateCalls,
	revisionCalls,
	mockDb,
	validateResult,
	serialCounter,
	definition,
} = vi.hoisted(() => {
	const selectQueue: unknown[][] = [];
	const insertCalls: Array<{
		table: unknown;
		values: Record<string, unknown>;
	}> = [];
	const updateCalls: Array<{
		table: unknown;
		values: Record<string, unknown>;
	}> = [];
	const revisionCalls: Array<Record<string, unknown>> = [];
	const serialCounter = { value: 0 };
	const validateResult: {
		issues: Array<{ fieldKey: string; message: string }>;
	} = { issues: [] };
	/** 定义快照：mock 工厂在模块求值前执行，故放在 hoisted 内 */
	const definition = {
		id: "def-1",
		code: "expense",
		name: "报销单",
		description: null,
		publishedVersionId: null,
		isPublished: true,
		sortOrder: 0,
		createdAt: new Date("2026-01-01"),
		updatedAt: new Date("2026-01-01"),
		publishedVersion: null,
		draft: null,
		schema: {
			version: 1,
			title: "报销单",
			fields: [],
			serial: { fieldKey: "no", prefix: "BX" },
		},
		version: 1,
	};

	const createChain = () => {
		const chain: Record<string, unknown> = {};
		for (const method of ["from", "where", "limit", "orderBy"]) {
			chain[method] = vi.fn(() => chain);
		}
		Object.defineProperty(chain, "then", {
			value: (onFulfilled: (value: unknown) => unknown) =>
				Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
		});
		return chain;
	};

	const baseRow = {
		id: "inst-1",
		definitionId: "def-1",
		definitionVersion: 1,
		status: "submitted",
		submitterId: "u1",
		submitterKind: "client",
		submittedAt: null,
		aiPending: false,
		createdAt: new Date("2026-01-01"),
		updatedAt: new Date("2026-01-01"),
		schemaSnapshot: { version: 1, title: "报销单", fields: [] },
		data: {},
		refSnapshot: null,
	};

	const mockDb = {
		select: vi.fn(() => createChain()),
		insert: vi.fn((table: unknown) => ({
			values: (values: Record<string, unknown>) => {
				insertCalls.push({ table, values });
				return { returning: vi.fn(async () => [{ ...baseRow, ...values }]) };
			},
		})),
		update: vi.fn((table: unknown) => ({
			set: (values: Record<string, unknown>) => {
				updateCalls.push({ table, values });
				return {
					where: () => ({
						returning: vi.fn(async () => [{ ...baseRow, ...values }]),
					}),
				};
			},
		})),
	};

	return {
		selectQueue,
		insertCalls,
		updateCalls,
		revisionCalls,
		mockDb,
		validateResult,
		serialCounter,
		definition,
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));
vi.mock("#/services/form-engine/form-data.server", () => ({
	validateInstanceData: vi.fn(async (_schema: FormSchema, data: JsonValue) => ({
		data,
		issues: validateResult.issues,
	})),
	buildRefSnapshot: vi.fn(async () => ({})),
	initialInstanceData: vi.fn(() => ({})),
}));
vi.mock("#/services/form-engine/form-definition.server", () => ({
	assertFormDefinitionExists: vi.fn(async () => definition),
}));
vi.mock("#/services/form-engine/form-reference.server", () => ({
	resolveReferenceLabels: vi.fn(async () => []),
	validateReferences: vi.fn(async () => []),
}));
vi.mock("#/services/form-engine/form-revision.server", () => ({
	appendRevision: vi.fn(async (input: Record<string, unknown>) => {
		revisionCalls.push(input);
	}),
}));
vi.mock("#/services/form-engine/form-serial.server", () => ({
	nextSerialNo: vi.fn(async () => {
		serialCounter.value += 1;
		return `BX${serialCounter.value.toString().padStart(4, "0")}`;
	}),
}));

import { formInstance } from "#/db/schema";
import {
	type FormActor,
	reviseFormInstance,
	saveFormInstanceDraft,
	submitFormInstance,
} from "#/services/form-engine/form-instance.server";

const SCHEMA: FormSchema = {
	version: 1,
	title: "报销单",
	fields: [{ key: "title", type: "text", label: "标题" }],
	serial: { fieldKey: "no", prefix: "BX" },
};

const ACTOR: FormActor = { userId: "u1", kind: "client" };

function queueInstance(row: Record<string, unknown> | null) {
	selectQueue.push(row ? [row] : []);
}

describe("submitFormInstance", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		insertCalls.length = 0;
		updateCalls.length = 0;
		revisionCalls.length = 0;
		validateResult.issues = [];
		serialCounter.value = 0;
	});

	it("新建提交：取号、冻结快照、落修订并回调钩子", async () => {
		const onSubmitted = vi.fn(async () => undefined);

		const record = await submitFormInstance(
			{ definitionId: definition.id, data: { title: "差旅" } },
			ACTOR,
			{ onSubmitted },
		);

		const insert = insertCalls.find((call) => call.table === formInstance);
		expect(insert?.values).toMatchObject({
			status: "submitted",
			submitterId: "u1",
			submitterKind: "client",
			aiPending: false,
			data: { title: "差旅", no: "BX0001" },
		});
		expect(revisionCalls[0]).toMatchObject({
			instanceId: record.id,
			source: "submit",
			changedBy: "u1",
		});
		expect(onSubmitted).toHaveBeenCalledWith(record);
	});

	it("修改既有实例：不重新取号，保留首次提交时间", async () => {
		const submittedAt = new Date("2026-01-02");
		queueInstance({ id: "inst-1", status: "submitted", submittedAt });

		await submitFormInstance(
			{ definitionId: definition.id, id: "inst-1", data: { title: "改" } },
			ACTOR,
		);

		const update = updateCalls.find((call) => call.table === formInstance);
		expect(update?.values).toMatchObject({
			status: "submitted",
			submittedAt,
			data: { title: "改" },
		});
		expect(insertCalls).toHaveLength(0);
	});

	it("校验不通过时不落任何数据", async () => {
		validateResult.issues = [{ fieldKey: "title", message: "必填" }];

		await expect(
			submitFormInstance({ definitionId: definition.id, data: {} }, ACTOR),
		).rejects.toThrow("title：必填");
		expect(insertCalls).toHaveLength(0);
		expect(revisionCalls).toHaveLength(0);
	});
});

describe("reviseFormInstance", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		updateCalls.length = 0;
		revisionCalls.length = 0;
		validateResult.issues = [];
	});

	it("草稿不能被修订接口改写", async () => {
		queueInstance({
			id: "inst-1",
			status: "draft",
			schemaSnapshot: SCHEMA,
		});

		await expect(
			reviseFormInstance({ id: "inst-1", data: { title: "x" } }, ACTOR),
		).rejects.toThrow("草稿请使用保存草稿接口");
	});
});

describe("saveFormInstanceDraft", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("只能续填自己创建的草稿", async () => {
		await expect(
			saveFormInstanceDraft(
				{ definitionId: definition.id, id: "inst-1", data: {} },
				ACTOR,
			),
		).rejects.toThrow("实例不存在或已删除");
	});
});
