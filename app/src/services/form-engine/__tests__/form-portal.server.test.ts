/**
 * 门户表单服务的读写链路：初始化 / 草稿 / 提交 / 我的数据 / 详情 / 打印
 *
 * 高风险点逐个断言：越权（他人草稿、他人数据）、未发布表单不可写、hidden 字段
 * 在详情与打印中被剔除、提交钩子的 trigger 取值。
 * 纯函数（可见性判定 / hidden 剔除）在 form-portal.test.ts 覆盖。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	selectQueue,
	mockDb,
	mockGetPublished,
	mockListPublished,
	mockDataScope,
	mockFieldAccess,
	mockGetInstance,
	mockBlank,
	mockSaveDraft,
	mockSubmit,
	mockExtractTitle,
	mockSubmittedHook,
	mockDerived,
	mockSubtree,
	mockPrintHtml,
	mockOwnInstances,
} = vi.hoisted(() => {
	const selectQueue: unknown[][] = [];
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
			Promise.resolve(selectQueue.shift() ?? []).then(onFulfilled),
	});

	return {
		selectQueue,
		mockDb: { select: vi.fn(() => chain) },
		mockGetPublished: vi.fn(),
		mockListPublished: vi.fn(),
		mockDataScope: vi.fn(),
		mockFieldAccess: vi.fn(),
		mockGetInstance: vi.fn(),
		mockBlank: vi.fn(),
		mockSaveDraft: vi.fn(),
		mockSubmit: vi.fn(),
		mockExtractTitle: vi.fn(),
		mockSubmittedHook: vi.fn(),
		mockDerived: vi.fn(),
		mockSubtree: vi.fn(),
		mockPrintHtml: vi.fn(),
		mockOwnInstances: vi.fn(),
	};
});

vi.mock("#/db/index", () => ({ db: mockDb }));
vi.mock("#/services/client-dept/client-dept.server", () => ({
	getClientDeptSubtreeIds: mockSubtree,
}));
vi.mock("../form-definition.server", () => ({
	getPublishedFormDefinition: mockGetPublished,
	listPublishedFormDefinitions: mockListPublished,
}));
vi.mock("../form-permission.server", () => ({
	resolveDataScope: mockDataScope,
	resolveFieldAccessMap: mockFieldAccess,
}));
vi.mock("../form-instance.server", () => ({
	getFormInstance: mockGetInstance,
	blankInstanceData: mockBlank,
	saveFormInstanceDraft: mockSaveDraft,
	submitFormInstance: mockSubmit,
}));
vi.mock("../form-hooks.server", () => ({
	extractTitle: mockExtractTitle,
	handleInstanceSubmitted: mockSubmittedHook,
}));
vi.mock("../form-derived.server", () => ({
	resolveDerivedValues: mockDerived,
}));
vi.mock("../form-print.server", () => ({
	renderInstancePrintHtml: mockPrintHtml,
}));
vi.mock("../form-query.server", () => ({
	listOwnInstances: mockOwnInstances,
}));

import {
	getClientInstanceDetail,
	getPortalDraft,
	getPortalFormInit,
	listClientInstances,
	listPortalForms,
	renderClientPrint,
	resolveClientFormActor,
	saveClientDraft,
	submitClientForm,
} from "../form-portal.server";

const schema = {
	version: 1,
	fields: [{ key: "title", type: "text", label: "标题" }],
	titleFieldKey: "title",
};

const definition = { id: "def-1", name: "报销", schema };

function instance(overrides: Record<string, unknown> = {}) {
	return {
		id: "i1",
		definitionId: "def-1",
		submitterId: "u1",
		submitterKind: "client",
		status: "draft",
		data: { title: "差旅", secret: "x" },
		schemaSnapshot: schema,
		refSnapshot: { f1: [{ refId: "r1", label: "张三" }] },
		...overrides,
	} as never;
}

/** 用户行 + 主部门行的默认 select 队列（resolveClientFormActor 用） */
function queueActor(deptId: string | null = "dept-1") {
	selectQueue.push([{ roleIds: ["role-1"], leaderId: "u0" }]);
	selectQueue.push(deptId ? [{ deptId }] : []);
}

describe("resolveClientFormActor", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		mockSubtree.mockResolvedValue(["dept-1", "dept-2"]);
	});

	it("返回角色、主部门、部门子树与直属上级", async () => {
		queueActor();
		const actor = await resolveClientFormActor("u1");
		expect(actor).toEqual({
			userId: "u1",
			roleIds: ["role-1"],
			primaryDeptId: "dept-1",
			deptIds: ["dept-1", "dept-2"],
			leaderId: "u0",
		});
	});

	it("无主部门时不查子树", async () => {
		queueActor(null);
		const actor = await resolveClientFormActor("u1");
		expect(actor.primaryDeptId).toBeUndefined();
		expect(actor.deptIds).toBeUndefined();
		expect(mockSubtree).not.toHaveBeenCalled();
	});

	it("用户被删时报错", async () => {
		selectQueue.push([]);
		await expect(resolveClientFormActor("u9")).rejects.toThrow(/用户不存在/);
	});
});

describe("listPortalForms", () => {
	beforeEach(() => vi.clearAllMocks());

	it("透传关键词到已发布清单查询", async () => {
		mockListPublished.mockResolvedValue([{ id: "def-1" }]);
		const result = await listPortalForms("报销");
		expect(mockListPublished).toHaveBeenCalledWith("报销");
		expect(result).toHaveLength(1);
	});
});

describe("getPortalFormInit", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		mockBlank.mockReturnValue({ title: null });
	});

	it("未发布（或不存在）时拒绝初始化", async () => {
		mockGetPublished.mockResolvedValue(null);
		await expect(
			getPortalFormInit({ definitionId: "def-1", userId: "u1" }),
		).rejects.toThrow(/未发布/);
	});

	it("返回定义、空白数据与字段权限", async () => {
		mockGetPublished.mockResolvedValue(definition);
		queueActor();
		mockFieldAccess.mockResolvedValue({ title: "write" });

		const result = await getPortalFormInit({
			definitionId: "def-1",
			userId: "u1",
		});
		expect(result.definition).toBe(definition);
		expect(result.blankData).toEqual({ title: null });
		expect(result.fieldAccess).toEqual({ title: "write" });
	});
});

describe("getPortalDraft", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("记录不存在时报错", async () => {
		mockGetInstance.mockResolvedValue(null);
		await expect(
			getPortalDraft({ instanceId: "i1", userId: "u1" }),
		).rejects.toThrow(/记录不存在/);
	});

	it("他人的草稿不可续填", async () => {
		mockGetInstance.mockResolvedValue(instance({ submitterId: "u2" }));
		await expect(
			getPortalDraft({ instanceId: "i1", userId: "u1" }),
		).rejects.toThrow(/只能续填自己的草稿/);
	});

	it("已提交记录不可续填", async () => {
		mockGetInstance.mockResolvedValue(instance({ status: "submitted" }));
		await expect(
			getPortalDraft({ instanceId: "i1", userId: "u1" }),
		).rejects.toThrow(/已提交/);
	});

	it("本人草稿返回实例与字段权限", async () => {
		mockGetInstance.mockResolvedValue(instance());
		queueActor();
		mockFieldAccess.mockResolvedValue({ title: "write" });

		const result = await getPortalDraft({ instanceId: "i1", userId: "u1" });
		expect(result.instance.id).toBe("i1");
		expect(result.fieldAccess).toEqual({ title: "write" });
	});
});

describe("saveClientDraft", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		mockBlank.mockReturnValue({});
	});

	it("未发布的表单不可写（防猜 id 写入）", async () => {
		mockGetPublished.mockResolvedValue(null);
		await expect(
			saveClientDraft({ definitionId: "def-1", data: {}, userId: "u1" }),
		).rejects.toThrow(/未发布/);
	});

	it("改他人草稿时拒绝", async () => {
		mockGetPublished.mockResolvedValue(definition);
		mockGetInstance.mockResolvedValue(instance({ submitterId: "u2" }));
		await expect(
			saveClientDraft({
				definitionId: "def-1",
				id: "i1",
				data: {},
				userId: "u1",
			}),
		).rejects.toThrow(/只能修改自己的草稿/);
	});

	it("写入前剔除 hidden 字段，并以客户端身份落库", async () => {
		mockGetPublished.mockResolvedValue(definition);
		mockGetInstance.mockResolvedValue(instance());
		queueActor();
		mockFieldAccess.mockResolvedValue({ secret: "hidden", title: "write" });
		mockSaveDraft.mockResolvedValue(instance());

		await saveClientDraft({
			definitionId: "def-1",
			id: "i1",
			data: { title: "差旅", secret: "x" },
			userId: "u1",
		});

		expect(mockSaveDraft).toHaveBeenCalledWith(
			expect.objectContaining({ data: { title: "差旅" } }),
			{ userId: "u1", kind: "client" },
		);
	});
});

describe("submitClientForm", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		mockBlank.mockReturnValue({});
		mockSubmittedHook.mockResolvedValue(undefined);
		mockSubmit.mockResolvedValue(instance({ status: "submitted" }));
	});

	it("未发布的表单不可提交", async () => {
		mockGetPublished.mockResolvedValue(null);
		await expect(
			submitClientForm({ definitionId: "def-1", data: {}, userId: "u1" }),
		).rejects.toThrow(/未发布/);
	});

	it("新建提交触发 on_create 钩子", async () => {
		mockGetPublished.mockResolvedValue(definition);
		queueActor();
		mockFieldAccess.mockResolvedValue({});

		await submitClientForm({
			definitionId: "def-1",
			data: { title: "差旅" },
			userId: "u1",
		});

		expect(mockSubmit).toHaveBeenCalledWith(
			expect.objectContaining({ definitionId: "def-1" }),
			{ userId: "u1", kind: "client" },
			expect.objectContaining({
				person: { userId: "u1", deptId: "dept-1", leaderId: "u0" },
			}),
		);
		expect(mockSubmittedHook).toHaveBeenCalledWith(
			expect.objectContaining({
				trigger: "on_create",
				changedFields: ["title"],
			}),
		);
	});

	it("续填提交触发 on_update 钩子", async () => {
		mockGetPublished.mockResolvedValue(definition);
		mockGetInstance.mockResolvedValue(instance());
		queueActor();
		mockFieldAccess.mockResolvedValue({});

		await submitClientForm({
			definitionId: "def-1",
			id: "i1",
			data: { title: "差旅" },
			userId: "u1",
		});

		expect(mockSubmittedHook).toHaveBeenCalledWith(
			expect.objectContaining({ trigger: "on_update" }),
		);
	});

	it("审批启动后返回最新实例状态，而不是提交前的 submitted", async () => {
		mockGetPublished.mockResolvedValue(definition);
		queueActor();
		mockFieldAccess.mockResolvedValue({});
		mockSubmit.mockResolvedValue(instance({ status: "submitted" }));
		mockGetInstance.mockResolvedValue(instance({ status: "approving" }));

		const result = await submitClientForm({
			definitionId: "def-1",
			data: { title: "差旅" },
			userId: "u1",
		});

		expect(mockSubmittedHook).toHaveBeenCalledTimes(1);
		expect(result.status).toBe("approving");
	});
});

describe("listClientInstances", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		mockActorDefaults();
	});

	function mockActorDefaults() {
		queueActor();
		mockOwnInstances.mockResolvedValue({
			records: [
				instance({ id: "i1", definitionId: "def-1" }),
				instance({ id: "i2", definitionId: "def-2" }),
			],
			total: 2,
			page: 1,
			pageSize: 20,
		});
		// loadDefinitions：两条定义（def-2 的标题字段被 hidden）
		selectQueue.push([
			{ id: "def-1", name: "报销", schema },
			{ id: "def-2", name: "请假", schema },
		]);
		mockFieldAccess.mockImplementation(
			async (args: { definitionId: string }) =>
				args.definitionId === "def-2" ? { title: "hidden" } : {},
		);
		mockExtractTitle.mockReturnValue("差旅报销");
	}

	it("按定义补标题；标题字段 hidden 时回退为记录 id 前缀", async () => {
		const result = await listClientInstances({ userId: "u1" });

		expect(result.records[0]?.definitionName).toBe("报销");
		expect(result.records[0]?.title).toBe("差旅报销");
		expect(result.records[1]?.title).toBe("记录 i2");
		expect(mockExtractTitle).toHaveBeenCalledTimes(1);
	});
});

describe("getClientInstanceDetail", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
	});

	it("记录不存在时报错", async () => {
		mockGetInstance.mockResolvedValue(null);
		await expect(
			getClientInstanceDetail({ instanceId: "i1", userId: "u1" }),
		).rejects.toThrow(/记录不存在/);
	});

	it("他人记录且数据范围不放行时拒绝", async () => {
		mockGetInstance.mockResolvedValue(instance({ submitterId: "u2" }));
		queueActor();
		mockDataScope.mockResolvedValue({ kind: "anyOf", clauses: [] });
		await expect(
			getClientInstanceDetail({ instanceId: "i1", userId: "u1" }),
		).rejects.toThrow(/无权查看/);
	});

	it("合并派生值、剔除 hidden 字段并带出引用标签", async () => {
		mockGetInstance.mockResolvedValue(instance());
		queueActor();
		mockFieldAccess.mockResolvedValue({ secret: "hidden" });
		mockDerived.mockResolvedValue([{ net: 8 }]);
		selectQueue.push([{ name: "报销" }]);

		const result = await getClientInstanceDetail({
			instanceId: "i1",
			userId: "u1",
		});

		expect(result.instance.data).toEqual({ title: "差旅", net: 8 });
		expect(result.definitionName).toBe("报销");
		expect(result.refLabels).toEqual({ r1: "张三" });
	});
});

describe("renderClientPrint", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		selectQueue.length = 0;
		mockPrintHtml.mockResolvedValue("<html></html>");
	});

	it("不可见记录不进入打印", async () => {
		mockGetInstance.mockResolvedValue(instance({ submitterId: "u2" }));
		queueActor();
		mockDataScope.mockResolvedValue({ kind: "anyOf", clauses: [] });
		await expect(
			renderClientPrint({ instanceId: "i1", userId: "u1" }),
		).rejects.toThrow(/无权查看/);
	});

	it("打印数据同样剔除 hidden 字段", async () => {
		mockGetInstance.mockResolvedValue(instance());
		queueActor();
		mockFieldAccess.mockResolvedValue({ secret: "hidden" });

		const html = await renderClientPrint({ instanceId: "i1", userId: "u1" });

		expect(html).toBe("<html></html>");
		const arg = mockPrintHtml.mock.calls[0]?.[0] as {
			instance: { data: Record<string, unknown> };
		};
		expect(arg.instance.data).toEqual({ title: "差旅" });
	});
});
