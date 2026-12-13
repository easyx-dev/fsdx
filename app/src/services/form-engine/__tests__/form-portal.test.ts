/**
 * 门户可见性与字段裁剪：本人 / 负责人 / 数据范围 / fail-closed
 *
 * 这是员工侧最容易越权的一层，因此用纯函数单测锁定口径。
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb } = vi.hoisted(() => ({
	mockDb: { select: vi.fn() },
}));

vi.mock("#/db/index", () => ({ db: mockDb }));

import type { FormSchema } from "@fsdx/form-engine/schema";
import {
	isClientInstanceVisible,
	stripHiddenFields,
} from "#/services/form-engine/form-portal.server";

const schema: FormSchema = {
	version: 1,
	titleFieldKey: "title",
	ownerFieldKey: "applicant",
	fields: [
		{ key: "title", type: "text", label: "标题" },
		{
			key: "applicant",
			type: "reference",
			label: "申请人",
			reference: { source: "user" },
		},
		{ key: "secret", type: "text", label: "机密" },
	],
};

const actor = { userId: "u-me" };

describe("isClientInstanceVisible", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("本人提交始终可见（即使数据范围 fail-closed）", () => {
		expect(
			isClientInstanceVisible({
				instance: { submitterId: "u-me", data: {} },
				schema,
				actor,
				condition: { kind: "anyOf", clauses: [] },
			}),
		).toBe(true);
	});

	it("他人提交但本人为 ownerFieldKey 指向的负责人时可见", () => {
		expect(
			isClientInstanceVisible({
				instance: {
					submitterId: "u-other",
					data: { applicant: "u-me" },
				},
				schema,
				actor,
			}),
		).toBe(true);
	});

	it("多值负责人包含本人时同样可见", () => {
		expect(
			isClientInstanceVisible({
				instance: {
					submitterId: "u-other",
					data: { applicant: ["u-a", "u-me"] },
				},
				schema,
				actor,
			}),
		).toBe(true);
	});

	it("数据范围为 all 时他人数据可见", () => {
		expect(
			isClientInstanceVisible({
				instance: { submitterId: "u-other", data: {} },
				schema,
				actor,
				condition: { kind: "all" },
			}),
		).toBe(true);
	});

	it("数据范围为空（fail-closed）时拒绝他人数据", () => {
		expect(
			isClientInstanceVisible({
				instance: { submitterId: "u-other", data: {} },
				schema,
				actor,
				condition: { kind: "anyOf", clauses: [] },
			}),
		).toBe(false);
	});

	it("部门范围命中提交人主部门时可见", () => {
		expect(
			isClientInstanceVisible({
				instance: { submitterId: "u-other", data: {} },
				schema,
				actor,
				condition: {
					kind: "anyOf",
					clauses: [{ kind: "submitterDept", deptIds: ["d-1"] }],
				},
				submitterDeptId: "d-1",
			}),
		).toBe(true);
		expect(
			isClientInstanceVisible({
				instance: { submitterId: "u-other", data: {} },
				schema,
				actor,
				condition: {
					kind: "anyOf",
					clauses: [{ kind: "submitterDept", deptIds: ["d-1"] }],
				},
				submitterDeptId: "d-2",
			}),
		).toBe(false);
	});
});

describe("stripHiddenFields", () => {
	it("只剔除 hidden，read/write 保留", () => {
		const data = { title: "t", secret: "s", note: "n" };
		expect(
			stripHiddenFields(data, {
				secret: "hidden",
				note: "read",
			}),
		).toEqual({ title: "t", note: "n" });
	});

	it("无权限配置时原样返回", () => {
		expect(stripHiddenFields({ a: 1 }, {})).toEqual({ a: 1 });
	});
});
