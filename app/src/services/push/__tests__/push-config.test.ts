/**
 * 推送配置服务测试：预置播种、删除保护、运维策略的告警强制关闭、健康检查
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockDb, mockSelectRows, mockCount, mockUpdateRows, makeSelectChain } =
	vi.hoisted(() => {
		const rows = vi.fn().mockResolvedValue([]);
		const updateRows = vi.fn().mockResolvedValue([{ id: "u-1" }]);

		/** 可 await 的 select 链（from / where / orderBy / limit / offset 均返回自身） */
		const makeSelectChain = () => {
			const chain: Record<string, unknown> = {};
			const self = () => chain;
			chain.from = vi.fn(self);
			chain.where = vi.fn(self);
			chain.orderBy = vi.fn(self);
			chain.limit = vi.fn(self);
			chain.offset = vi.fn(self);
			Object.defineProperty(chain, "then", {
				value: (onFulfilled: (value: unknown) => unknown) =>
					rows().then(onFulfilled),
			});
			return chain;
		};

		return {
			mockSelectRows: rows,
			mockCount: vi.fn().mockResolvedValue(0),
			mockUpdateRows: updateRows,
			makeSelectChain,
			mockDb: {
				select: vi.fn(() => makeSelectChain()),
				$count: vi.fn(() => mockCount()),
				insert: vi.fn(() => ({
					values: vi.fn(() => ({ returning: vi.fn() })),
				})),
				update: vi.fn(() => ({
					set: vi.fn(() => ({
						where: vi.fn(() => ({ returning: vi.fn(() => updateRows()) })),
					})),
				})),
				delete: vi.fn(() => ({ where: vi.fn() })),
			},
		};
	});

vi.mock("#/db", () => ({ db: mockDb }));
vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
}));

import {
	checkPushHealth,
	createChannel,
	createPolicy,
	createTemplate,
	deleteChannel,
	deletePolicy,
	deleteTemplate,
	ensurePushPolicyPresets,
	ensurePushPresets,
	getChannelByCode,
	getChannelList,
	getPolicyById,
	getPolicyList,
	getTemplateList,
	updateChannel,
	updatePolicy,
	updateTemplate,
} from "#/services/push/push-config.server";
import { logger } from "#/shared-services/logger";
import { extractSqlText } from "#/test-utils/sql-text";

beforeEach(() => {
	vi.clearAllMocks();
	// clearAllMocks 不清除 mockImplementation，用例里改过的实现需在此复位
	mockDb.select.mockImplementation(() => makeSelectChain());
	mockSelectRows.mockResolvedValue([]);
	mockCount.mockResolvedValue(0);
	mockUpdateRows.mockResolvedValue([{ id: "u-1" }]);
});

describe("ensurePushPresets", () => {
	it("渠道全部缺失时按预置清单创建，且默认停用、凭据为空", async () => {
		const valuesMock = vi.fn().mockResolvedValue(undefined);
		mockDb.insert.mockReturnValue({ values: valuesMock });

		await ensurePushPresets();

		const inserted = valuesMock.mock.calls.map(
			(call) => call[0] as Record<string, unknown>,
		);
		const channels = inserted.filter((row) => "config" in row && "code" in row);
		expect(channels.length).toBeGreaterThanOrEqual(2);
		for (const channel of channels) {
			expect(channel.enabled).toBe(false);
			expect(channel.isSystem).toBe(true);
		}
	});

	it("预置项已存在时不重复创建", async () => {
		mockSelectRows.mockResolvedValue([{ id: "existing" }]);
		const valuesMock = vi.fn().mockResolvedValue(undefined);
		mockDb.insert.mockReturnValue({ values: valuesMock });

		await ensurePushPresets();

		expect(valuesMock).not.toHaveBeenCalled();
	});
});

describe("ensurePushPolicyPresets", () => {
	it("宿主登记的场景按渠道 code 解析为 id 后落库", async () => {
		// 第一次 select 是「策略是否已存在」，第二次是解析渠道 code
		mockSelectRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ id: "ch-1", code: "default-email" }]);
		const valuesMock = vi.fn().mockResolvedValue(undefined);
		mockDb.insert.mockReturnValue({ values: valuesMock });

		await ensurePushPolicyPresets([
			{
				code: "host:task-assigned",
				name: "宿主任务指派",
				stages: [{ channelCodes: ["default-email"], label: "主通道" }],
				alertOnFailure: false,
				silenceWindowSeconds: 0,
				description: "宿主模块的场景到达时通知接收人",
			},
		]);

		expect(valuesMock).toHaveBeenCalledWith(
			expect.objectContaining({
				code: "host:task-assigned",
				isSystem: true,
				stages: [{ channelIds: ["ch-1"], label: "主通道" }],
			}),
		);
	});

	it("策略已存在时跳过，不覆盖运维调整", async () => {
		mockSelectRows.mockResolvedValue([{ id: "existing" }]);
		const valuesMock = vi.fn().mockResolvedValue(undefined);
		mockDb.insert.mockReturnValue({ values: valuesMock });

		await ensurePushPolicyPresets([
			{
				code: "host:task-assigned",
				name: "宿主任务指派",
				stages: [{ channelCodes: ["default-email"] }],
				alertOnFailure: false,
				silenceWindowSeconds: 0,
				description: "",
			},
		]);

		expect(valuesMock).not.toHaveBeenCalled();
	});
});

describe("getChannelByCode", () => {
	it("按 code 返回渠道", async () => {
		mockSelectRows.mockResolvedValue([{ id: "c1", code: "default-email" }]);

		const channel = await getChannelByCode("default-email");

		expect(channel?.id).toBe("c1");
	});
});

describe("deleteChannel", () => {
	it("预置渠道不可删除", async () => {
		mockSelectRows.mockResolvedValue([
			{
				id: "c1",
				isSystem: true,
				code: "default-email",
				config: { type: "email" },
			},
		]);

		await expect(deleteChannel("c1")).rejects.toThrow("预置渠道不可删除");
	});

	it("被策略引用的渠道不可删除，并列出引用策略", async () => {
		mockSelectRows
			.mockResolvedValueOnce([
				{
					id: "c1",
					isSystem: false,
					code: "custom-sms",
					config: { type: "sms" },
				},
			])
			.mockResolvedValueOnce([
				{ code: "email-verify-code", stages: [{ channelIds: ["c1"] }] },
			]);

		await expect(deleteChannel("c1")).rejects.toThrow(/正被 1 条策略使用/);
	});
});

describe("deletePolicy", () => {
	it("预置策略不可删除", async () => {
		mockSelectRows.mockResolvedValue([
			{ id: "p1", isSystem: true, code: "ops-default", stages: [] },
		]);

		await expect(deletePolicy("p1")).rejects.toThrow("预置策略不可删除");
	});
});

describe("updatePolicy", () => {
	it("运维策略的失败告警被强制关闭（防递归）", async () => {
		mockSelectRows.mockResolvedValueOnce([
			{ id: "p1", isSystem: true, code: "ops-default", stages: [] },
		]);
		const setMock = vi.fn((_payload: Record<string, unknown>) => ({
			where: vi.fn(() => ({
				returning: vi.fn(() => mockUpdateRows()),
			})),
		}));
		mockDb.update.mockReturnValue({ set: setMock } as never);

		await updatePolicy("p1", { alertOnFailure: true });

		const payload = setMock.mock.calls[0]?.[0];
		expect(payload?.alertOnFailure).toBe(false);
	});
});

describe("deleteTemplate", () => {
	it("预置模板不可删除", async () => {
		mockSelectRows.mockResolvedValue([{ id: "t1", isSystem: true }]);

		await expect(deleteTemplate("t1")).rejects.toThrow("预置模板不可删除");
	});
});

describe("checkPushHealth", () => {
	it("验证码场景未启用时告警", async () => {
		mockSelectRows.mockResolvedValue([
			{ id: "p1", code: "email-verify-code", enabled: false, stages: [] },
		]);

		await checkPushHealth();

		expect(logger.warn).toHaveBeenCalledWith(
			expect.stringContaining("邮箱验证码场景未启用"),
		);
	});

	it("渠道全部停用时告警", async () => {
		mockSelectRows
			.mockResolvedValueOnce([
				{
					id: "p1",
					code: "email-verify-code",
					enabled: true,
					stages: [{ channelIds: ["c1"] }],
				},
			])
			.mockResolvedValueOnce([{ count: 0 }]);

		await checkPushHealth();

		expect(logger.warn).toHaveBeenCalledWith(
			expect.stringContaining("所有渠道均已停用"),
		);
	});

	it("渠道可用时不告警", async () => {
		mockSelectRows
			.mockResolvedValueOnce([
				{
					id: "p1",
					code: "email-verify-code",
					enabled: true,
					stages: [{ channelIds: ["c1"] }],
				},
			])
			.mockResolvedValueOnce([{ count: 1 }]);

		await checkPushHealth();

		expect(logger.warn).not.toHaveBeenCalled();
	});
});

/** 一条渠道行 */
function channelRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "c-1",
		code: "default-email",
		name: "默认邮箱",
		type: "email",
		config: { type: "email", host: "smtp.test", port: 587, replyTo: "a@b.c" },
		enabled: true,
		isSystem: false,
		description: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		deletedAt: null,
		...overrides,
	};
}

/** 一条策略行 */
function policyRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "p-1",
		code: "email-verify-code",
		name: "邮箱验证码",
		stages: [{ channelIds: ["c-1", "c-2"] }],
		enabled: true,
		alertOnFailure: true,
		silenceWindowSeconds: 0,
		isSystem: false,
		description: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		deletedAt: null,
		...overrides,
	};
}

/** 一条模板行 */
function templateRow(overrides: Record<string, unknown> = {}) {
	return {
		id: "t-1",
		code: "email-verify-code",
		name: "验证码邮件",
		channelType: "email",
		format: "text",
		title: "验证码",
		content: "你的验证码是 {{code}}",
		variables: ["code"],
		isSystem: false,
		description: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		deletedAt: null,
		...overrides,
	};
}

/** 第 n 次 select 调用用到的查询链（select 每次返回新链） */
function chainAt(nth: number): any {
	return mockDb.select.mock.results[nth]?.value;
}

/** 列表查询参数（补齐必填分页字段） */
const listParams = { page: 1, pageSize: 20 };

describe("getChannelList", () => {
	it("返回标准分页结构", async () => {
		mockSelectRows
			.mockResolvedValueOnce([channelRow()])
			.mockResolvedValueOnce([]);
		mockCount.mockResolvedValue(1);

		const result = await getChannelList(listParams);

		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("按策略引用次数回填 referencedBy", async () => {
		mockSelectRows
			.mockResolvedValueOnce([channelRow({ id: "c-1" })])
			// 两条策略都引用 c-1，另一条引用 c-2
			.mockResolvedValueOnce([
				{ stages: [{ channelIds: ["c-1"] }, { channelIds: ["c-1", "c-2"] }] },
				{ stages: [{ channelIds: ["c-2"] }] },
			]);

		const result = await getChannelList(listParams);

		expect(result.records[0].referencedBy).toBe(2);
	});

	it("未被任何策略引用时 referencedBy 为 0", async () => {
		mockSelectRows
			.mockResolvedValueOnce([channelRow()])
			.mockResolvedValueOnce([]);

		const result = await getChannelList(listParams);

		expect(result.records[0].referencedBy).toBe(0);
	});

	it("关键词与类型筛选进 where", async () => {
		mockSelectRows.mockResolvedValue([]);

		await getChannelList({ ...listParams, keyword: "邮箱", type: "email" });

		const where = extractSqlText(chainAt(0).where.mock.calls[0]?.[0]);
		expect(where).toContain("ilike");
		expect(where).toContain("邮箱");
		expect(where).toContain("type");
		expect(where).toContain("email");
	});

	it("空白关键词不生成模糊条件", async () => {
		mockSelectRows.mockResolvedValue([]);

		await getChannelList({ ...listParams, keyword: "   " });

		expect(extractSqlText(chainAt(0).where.mock.calls[0]?.[0])).not.toContain(
			"ilike",
		);
	});
});

describe("createChannel", () => {
	it("code 已被未删除行占用时拒绝", async () => {
		mockSelectRows.mockResolvedValue([{ id: "c-existing" }]);

		await expect(
			createChannel({ code: "default-email", name: "重名" } as never),
		).rejects.toThrow("渠道标识 default-email 已存在");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("创建成功并回传落库行", async () => {
		mockSelectRows.mockResolvedValue([]);
		const returning = vi
			.fn()
			.mockResolvedValue([channelRow({ id: "c-new", code: "custom-sms" })]);
		const values = vi.fn(() => ({ returning }));
		mockDb.insert.mockReturnValue({ values });

		const result = await createChannel({
			code: "custom-sms",
			name: "自定义短信",
		} as never);

		expect(result?.id).toBe("c-new");
		expect(values).toHaveBeenCalledWith({
			code: "custom-sms",
			name: "自定义短信",
		});
	});
});

describe("updateChannel", () => {
	it("渠道不存在时拒绝", async () => {
		mockSelectRows.mockResolvedValue([]);

		await expect(updateChannel("c-ghost", { name: "改名" })).rejects.toThrow(
			"渠道不存在",
		);
	});

	it("同类型渠道的 config 与旧值合并（未上表单的字段不清空）", async () => {
		mockSelectRows.mockResolvedValue([channelRow({ id: "c-1" })]);
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValueOnce({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return {
					where: vi.fn(() => ({ returning: vi.fn().mockResolvedValue([]) })),
				};
			}),
		} as never);

		await updateChannel("c-1", {
			type: "email",
			config: { type: "email", host: "smtp.new" } as never,
		});

		expect(setPayload?.config).toEqual({
			type: "email",
			host: "smtp.new",
			port: 587,
			replyTo: "a@b.c",
		});
	});

	it("换了类型时不做 config 合并（整体替换）", async () => {
		mockSelectRows.mockResolvedValue([channelRow({ id: "c-1" })]);
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValueOnce({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return {
					where: vi.fn(() => ({ returning: vi.fn().mockResolvedValue([]) })),
				};
			}),
		} as never);

		await updateChannel("c-1", {
			type: "sms",
			config: { type: "sms", signName: "签名", templates: [] } as never,
		});

		expect(setPayload?.config).toEqual({
			type: "sms",
			signName: "签名",
			templates: [],
		});
	});

	it("总是写入 updatedAt", async () => {
		mockSelectRows.mockResolvedValue([channelRow({ id: "c-1" })]);
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValueOnce({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return {
					where: vi.fn(() => ({ returning: vi.fn().mockResolvedValue([]) })),
				};
			}),
		} as never);

		await updateChannel("c-1", { name: "新名字" });

		expect(setPayload?.name).toBe("新名字");
		expect(setPayload?.updatedAt).toBeInstanceOf(Date);
	});
});

describe("getPolicyById", () => {
	it("按 id 返回策略", async () => {
		mockSelectRows.mockResolvedValue([policyRow()]);

		expect((await getPolicyById("p-1"))?.code).toBe("email-verify-code");
	});

	it("不存在时返回 undefined", async () => {
		mockSelectRows.mockResolvedValue([]);

		expect(await getPolicyById("p-ghost")).toBeUndefined();
	});
});

describe("getPolicyList", () => {
	it("返回分页结构并统计渠道可用性", async () => {
		mockSelectRows.mockResolvedValueOnce([policyRow()]).mockResolvedValueOnce([
			{ id: "c-1", enabled: true },
			{ id: "c-2", enabled: false },
		]);
		mockCount.mockResolvedValue(1);

		const result = await getPolicyList(listParams);

		expect(result.records[0]).toMatchObject({
			totalChannels: 2,
			enabledChannels: 1,
		});
		expect(result.total).toBe(1);
	});

	it("渠道全部停用时 enabledChannels 为 0", async () => {
		mockSelectRows
			.mockResolvedValueOnce([policyRow({ stages: [{ channelIds: ["c-1"] }] })])
			.mockResolvedValueOnce([{ id: "c-1", enabled: false }]);

		const result = await getPolicyList(listParams);

		expect(result.records[0]).toMatchObject({
			totalChannels: 1,
			enabledChannels: 0,
		});
	});

	it("关键词筛选进 where", async () => {
		mockSelectRows.mockResolvedValue([]);

		await getPolicyList({ ...listParams, keyword: "验证码" });

		const where = extractSqlText(chainAt(0).where.mock.calls[0]?.[0]);
		expect(where).toContain("ilike");
		expect(where).toContain("验证码");
	});
});

describe("createPolicy", () => {
	it("code 已被占用时拒绝", async () => {
		mockSelectRows.mockResolvedValue([{ id: "p-existing" }]);

		await expect(
			createPolicy({ code: "email-verify-code", name: "重名" } as never),
		).rejects.toThrow("场景标识 email-verify-code 已存在");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("创建成功并回传落库行", async () => {
		mockSelectRows.mockResolvedValue([]);
		const returning = vi
			.fn()
			.mockResolvedValue([policyRow({ id: "p-new", code: "custom-scene" })]);
		const values = vi.fn(() => ({ returning }));
		mockDb.insert.mockReturnValue({ values });

		const result = await createPolicy({
			code: "custom-scene",
			name: "自定义场景",
		} as never);

		expect(result?.id).toBe("p-new");
		expect(mockDb.insert).toHaveBeenCalledTimes(1);
	});
});

describe("getTemplateList", () => {
	it("返回标准分页结构", async () => {
		mockSelectRows.mockResolvedValue([templateRow()]);
		mockCount.mockResolvedValue(1);

		const result = await getTemplateList(listParams);

		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
	});

	it("空列表返回 records 空数组", async () => {
		mockSelectRows.mockResolvedValue([]);
		mockCount.mockResolvedValue(0);

		const result = await getTemplateList(listParams);

		expect(result.records).toEqual([]);
		expect(result.total).toBe(0);
	});

	it("类型筛选按 channel_type 过滤", async () => {
		mockSelectRows.mockResolvedValue([]);

		await getTemplateList({ ...listParams, type: "sms" });

		const where = extractSqlText(chainAt(0).where.mock.calls[0]?.[0]);
		expect(where).toContain("channel_type");
		expect(where).toContain("sms");
	});
});

describe("createTemplate", () => {
	it("code 已被占用时拒绝", async () => {
		mockSelectRows.mockResolvedValue([{ id: "t-existing" }]);

		await expect(
			createTemplate({ code: "email-verify-code", name: "重名" } as never),
		).rejects.toThrow("模板标识 email-verify-code 已存在");
	});

	it("创建成功并回传落库行", async () => {
		mockSelectRows.mockResolvedValue([]);
		const returning = vi
			.fn()
			.mockResolvedValue([templateRow({ id: "t-new", code: "custom-tpl" })]);
		const values = vi.fn(() => ({ returning }));
		mockDb.insert.mockReturnValue({ values });

		const result = await createTemplate({
			code: "custom-tpl",
			name: "自定义模板",
		} as never);

		expect(result?.id).toBe("t-new");
		expect(values).toHaveBeenCalledWith({
			code: "custom-tpl",
			name: "自定义模板",
		});
	});
});

describe("updateTemplate", () => {
	it("更新成功并回传落库行", async () => {
		mockUpdateRows.mockResolvedValue([templateRow({ title: "新标题" })]);

		const result = await updateTemplate("t-1", { title: "新标题" });

		expect(result?.title).toBe("新标题");
	});

	it("写入 updatedAt 并带上入参字段", async () => {
		let setPayload: Record<string, unknown> | undefined;
		mockDb.update.mockReturnValueOnce({
			set: vi.fn((payload: Record<string, unknown>) => {
				setPayload = payload;
				return {
					where: vi.fn(() => ({ returning: vi.fn().mockResolvedValue([]) })),
				};
			}),
		} as never);

		await updateTemplate("t-1", { content: "新内容" });

		expect(setPayload?.content).toBe("新内容");
		expect(setPayload?.updatedAt).toBeInstanceOf(Date);
	});

	it("记录不存在时返回 undefined（不抛错）", async () => {
		mockUpdateRows.mockResolvedValue([]);

		expect(await updateTemplate("t-ghost", { title: "x" })).toBeUndefined();
	});
});
