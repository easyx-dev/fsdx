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
	deleteChannel,
	deletePolicy,
	deleteTemplate,
	ensurePushPolicyPresets,
	ensurePushPresets,
	getChannelByCode,
	updatePolicy,
} from "#/services/push/push-config.server";
import { logger } from "#/shared-services/logger";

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
