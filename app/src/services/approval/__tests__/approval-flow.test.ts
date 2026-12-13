/**
 * 审批绑定解析：精确绑定 / 类型默认绑定 / 未发布流程不返回配置
 *
 * 只覆盖填写页使用的只读摘要，不触达模板 CRUD；数据库查询按顺序出队模拟。
 */
import { createEmptyFlow } from "@fsdx/approval/schema";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { selectQueue, mockDb } = vi.hoisted(() => {
	const queue: unknown[][] = [];
	const chain: Record<string, unknown> = {};
	for (const method of [
		"from",
		"leftJoin",
		"where",
		"limit",
		"orderBy",
		"offset",
	]) {
		chain[method] = vi.fn(() => chain);
	}
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			Promise.resolve(queue.shift() ?? []).then(onFulfilled),
	});
	return {
		selectQueue: queue,
		mockDb: { select: vi.fn(() => chain) },
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));

import { getEffectiveApprovalBinding } from "../approval-flow.server";

const FLOW_ID = "11111111-1111-4111-8111-111111111111";
const config = createEmptyFlow();

function flowRow() {
	return {
		id: FLOW_ID,
		code: "leave",
		name: "请假审批",
		description: null,
		subjectType: "form_instance",
		isPublished: true,
		publishedVersionId: "22222222-2222-4222-8222-222222222222",
		sortOrder: 0,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-02T00:00:00Z"),
		deletedAt: null,
	};
}

describe("getEffectiveApprovalBinding", () => {
	beforeEach(() => {
		selectQueue.length = 0;
		vi.clearAllMocks();
	});

	it("精确绑定已发布流程时返回版本与配置", async () => {
		selectQueue.push([{ flowId: FLOW_ID, kind: "flow" }]);
		selectQueue.push([
			{
				flow: flowRow(),
				versionConfig: config,
				version: 2,
				draftConfig: null,
				draftVersion: null,
				draftBaseVersion: null,
			},
		]);
		selectQueue.push([
			{
				id: FLOW_ID,
				isPublished: true,
				publishedVersionId: "22222222-2222-4222-8222-222222222222",
				version: 2,
				config,
			},
		]);

		const result = await getEffectiveApprovalBinding({
			subjectType: "form_instance",
			subjectId: "33333333-3333-4333-8333-333333333333",
		});

		expect(result).toMatchObject({
			kind: "flow",
			flowId: FLOW_ID,
			flowName: "请假审批",
			isPublished: true,
			version: 2,
		});
		expect(result).toMatchObject({ config });
	});

	it("明确关闭审批的绑定不回落类型默认流程", async () => {
		selectQueue.push([{ flowId: null, kind: "none" }]);

		const result = await getEffectiveApprovalBinding({
			subjectType: "form_instance",
			subjectId: "33333333-3333-4333-8333-333333333333",
		});

		expect(result).toEqual({ kind: "none" });
	});

	it("绑定流程未发布时不返回草稿配置", async () => {
		selectQueue.push([{ flowId: FLOW_ID, kind: "flow" }]);
		selectQueue.push([
			{
				flow: { ...flowRow(), isPublished: false, publishedVersionId: null },
				versionConfig: null,
				version: null,
				draftConfig: config,
				draftVersion: 1,
				draftBaseVersion: 0,
			},
		]);

		const result = await getEffectiveApprovalBinding({
			subjectType: "form_instance",
			subjectId: "33333333-3333-4333-8333-333333333333",
		});

		expect(result).toMatchObject({
			kind: "flow",
			flowId: FLOW_ID,
			isPublished: false,
			version: null,
			config: null,
		});
	});

	it("无精确绑定时回落到类型默认绑定", async () => {
		selectQueue.push([]);
		selectQueue.push([{ flowId: FLOW_ID, kind: "flow" }]);
		selectQueue.push([
			{
				flow: flowRow(),
				versionConfig: config,
				version: 1,
				draftConfig: null,
				draftVersion: null,
				draftBaseVersion: null,
			},
		]);
		selectQueue.push([
			{
				id: FLOW_ID,
				isPublished: true,
				publishedVersionId: "22222222-2222-4222-8222-222222222222",
				version: 1,
				config,
			},
		]);

		const result = await getEffectiveApprovalBinding({
			subjectType: "form_instance",
			subjectId: "33333333-3333-4333-8333-333333333333",
		});

		expect(result).toMatchObject({ kind: "flow", flowId: FLOW_ID, version: 1 });
	});

	it("没有任何绑定时返回 null", async () => {
		selectQueue.push([]);
		selectQueue.push([]);
		await expect(
			getEffectiveApprovalBinding({
				subjectType: "form_instance",
				subjectId: "33333333-3333-4333-8333-333333333333",
			}),
		).resolves.toBeNull();
	});
});
