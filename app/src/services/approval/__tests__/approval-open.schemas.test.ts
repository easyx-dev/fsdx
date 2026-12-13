/**
 * 审批开放 API 请求体 schema：令牌类型各自的约束
 */

import { describe, expect, it } from "vitest";
import {
	appInstanceCreateSchema,
	userInstanceCreateSchema,
} from "#/services/approval/approval-open.schemas";

const base = { subjectType: "form_instance", subjectId: "s-1" };

describe("userInstanceCreateSchema", () => {
	it("接受普通主体", () => {
		expect(userInstanceCreateSchema.safeParse(base).success).toBe(true);
	});

	it("拒绝 external 主体（外部单据只能由应用令牌创建）", () => {
		const result = userInstanceCreateSchema.safeParse({
			...base,
			subjectType: "external",
			title: "x",
			values: {},
			fields: [],
		});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0]?.message).toContain("应用令牌");
		}
	});
});

describe("appInstanceCreateSchema", () => {
	it("允许 external 主体与外部提交人", () => {
		expect(
			appInstanceCreateSchema.safeParse({
				...base,
				subjectType: "external",
				submitterExternalId: "ext-1",
			}).success,
		).toBe(true);
	});

	it("不允许外部提交人之外的调用方字段进入用户 schema", () => {
		// 用户 schema 没有 submitter 字段：多余键被剥离，不会透传到服务层
		const parsed = userInstanceCreateSchema.safeParse({
			...base,
			submitterId: "11111111-1111-4111-8111-111111111111",
		});
		expect(parsed.success).toBe(true);
		if (parsed.success) {
			expect(parsed.data).not.toHaveProperty("submitterId");
		}
	});
});
