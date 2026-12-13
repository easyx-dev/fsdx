import { describe, expect, it, vi } from "vitest";
import {
	describeApprovalSubject,
	hasApprovalSubjectAdapter,
	listApprovalSubjectTypes,
	registerApprovalSubjectAdapter,
} from "../approval-subject.server";

/** 主体适配器注册表：注册 / 查询 / 重名保护 / 未接入报错（不触库） */
describe("approval subject registry", () => {
	it("注册后可查询并描述主体", async () => {
		const adapter = {
			type: "test_subject",
			describe: vi.fn(async () => ({
				title: "测试单据",
				values: {},
				fields: [],
			})),
			applyOutcome: vi.fn(async () => undefined),
		};
		registerApprovalSubjectAdapter(adapter);
		expect(hasApprovalSubjectAdapter("test_subject")).toBe(true);
		expect(listApprovalSubjectTypes()).toContain("test_subject");

		const snapshot = await describeApprovalSubject("test_subject", "x");
		expect(snapshot.title).toBe("测试单据");
		expect(adapter.describe).toHaveBeenCalledWith("x");
	});

	it("重名注册抛错", () => {
		const adapter = {
			type: "dup_subject",
			describe: async () => ({ title: "", values: {}, fields: [] }),
			applyOutcome: async () => undefined,
		};
		registerApprovalSubjectAdapter(adapter);
		expect(() => registerApprovalSubjectAdapter(adapter)).toThrow("已注册");
	});

	it("未接入类型描述时报错", async () => {
		await expect(
			describeApprovalSubject("missing_subject", "x"),
		).rejects.toThrow("未接入审批主体类型");
	});
});
