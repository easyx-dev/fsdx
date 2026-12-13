/**
 * 接入应用管理 schema：名称必填、id 必须是 uuid、启停为布尔
 */

import { describe, expect, it } from "vitest";
import {
	apiClientCreateSchema,
	apiClientIdSchema,
	apiClientUpdateSchema,
} from "#/services/api-client/api-client.schemas";

const UUID = "11111111-1111-4111-8111-111111111111";

describe("apiClientCreateSchema", () => {
	it("名称必填且不超长", () => {
		expect(apiClientCreateSchema.safeParse({ name: "" }).success).toBe(false);
		expect(
			apiClientCreateSchema.safeParse({ name: "x".repeat(101) }).success,
		).toBe(false);
		expect(apiClientCreateSchema.safeParse({ name: "合同系统" }).success).toBe(
			true,
		);
	});

	it("用途说明可选且有上限", () => {
		expect(
			apiClientCreateSchema.safeParse({
				name: "x",
				description: "y".repeat(501),
			}).success,
		).toBe(false);
	});
});

describe("apiClientUpdateSchema", () => {
	it("拒绝非 uuid / 只接受布尔启停", () => {
		expect(apiClientUpdateSchema.safeParse({ id: "bad" }).success).toBe(false);
		expect(
			apiClientUpdateSchema.safeParse({ id: UUID, isEnabled: "yes" }).success,
		).toBe(false);
		expect(
			apiClientUpdateSchema.safeParse({ id: UUID, isEnabled: false }).success,
		).toBe(true);
	});
});

describe("apiClientIdSchema", () => {
	it("要求 uuid", () => {
		expect(apiClientIdSchema.safeParse({ id: UUID }).success).toBe(true);
		expect(apiClientIdSchema.safeParse({ id: "1" }).success).toBe(false);
	});
});
