import { createEmptyFlow } from "@fsdx/approval/schema";
import { describe, expect, it } from "vitest";
import {
	approvalBindingSchema,
	approvalCancelSchema,
	approvalDecideSchema,
	approvalFlowCreateSchema,
	approvalInstanceListSchema,
	myApprovalsSchema,
	returnedFormSaveSchema,
} from "../approval.schemas";

describe("approvalDecideSchema", () => {
	it("接受三种动作与可选意见", () => {
		for (const action of ["approve", "reject", "return"] as const) {
			expect(
				approvalDecideSchema.safeParse({
					taskId: "11111111-1111-4111-8111-111111111111",
					action,
					comment: "ok",
				}).success,
			).toBe(true);
		}
	});

	it("拒绝非法动作与超长意见", () => {
		expect(
			approvalDecideSchema.safeParse({
				taskId: "11111111-1111-4111-8111-111111111111",
				action: "transfer",
			}).success,
		).toBe(false);
		expect(
			approvalDecideSchema.safeParse({
				taskId: "11111111-1111-4111-8111-111111111111",
				action: "approve",
				comment: "x".repeat(2001),
			}).success,
		).toBe(false);
	});
});

describe("approvalCancelSchema", () => {
	it("终止必须填原因", () => {
		expect(
			approvalCancelSchema.safeParse({
				instanceId: "11111111-1111-4111-8111-111111111111",
				reason: "",
			}).success,
		).toBe(false);
		expect(
			approvalCancelSchema.safeParse({
				instanceId: "11111111-1111-4111-8111-111111111111",
				reason: "关联单据失效",
			}).success,
		).toBe(true);
	});
});

describe("approvalFlowCreateSchema", () => {
	it("接受最小流程并校验编码格式", () => {
		expect(
			approvalFlowCreateSchema.safeParse({
				code: "leave-approval",
				name: "请假审批",
				config: createEmptyFlow(),
			}).success,
		).toBe(true);
		expect(
			approvalFlowCreateSchema.safeParse({
				code: "Bad Code",
				name: "x",
				config: createEmptyFlow(),
			}).success,
		).toBe(false);
	});
});

describe("approvalBindingSchema", () => {
	it("subjectId 可空，flowId 必填", () => {
		expect(
			approvalBindingSchema.safeParse({
				subjectType: "form_instance",
				subjectId: null,
				flowId: "11111111-1111-4111-8111-111111111111",
			}).success,
		).toBe(true);
		expect(
			approvalBindingSchema.safeParse({
				subjectType: "form_instance",
			}).success,
		).toBe(false);
	});
});

describe("approvalInstanceListSchema", () => {
	it("结果枚举受限", () => {
		expect(
			approvalInstanceListSchema.safeParse({ status: "running" }).success,
		).toBe(true);
		expect(
			approvalInstanceListSchema.safeParse({ result: "unknown" }).success,
		).toBe(false);
	});
});

describe("myApprovalsSchema", () => {
	it("只接受三种标签", () => {
		expect(myApprovalsSchema.safeParse({ tab: "cc" }).success).toBe(true);
		expect(myApprovalsSchema.safeParse({ tab: "all" }).success).toBe(false);
	});
});

describe("returnedFormSaveSchema", () => {
	it("要求实例与定义都是 uuid", () => {
		expect(
			returnedFormSaveSchema.safeParse({
				instanceId: "11111111-1111-4111-8111-111111111111",
				definitionId: "22222222-2222-4222-8222-222222222222",
				data: { title: "a" },
			}).success,
		).toBe(true);
		expect(
			returnedFormSaveSchema.safeParse({
				instanceId: "bad",
				definitionId: "bad",
				data: {},
			}).success,
		).toBe(false);
	});
});
