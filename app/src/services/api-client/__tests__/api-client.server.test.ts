/**
 * 接入应用 CRUD / 凭证校验：一次性密钥、前缀脱敏、停用与软删过滤
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockDb,
	mockSelectRows,
	mockReturningRows,
	mockInsertValues,
	mockUpdateSet,
} = vi.hoisted(() => {
	const selectRows = vi.fn().mockResolvedValue([]);
	const returningRows = vi.fn().mockResolvedValue([]);
	const insertValues = vi.fn(() => insertChain);
	const updateSet = vi.fn(() => writeChain);
	const selectChain: any = {
		from: () => selectChain,
		where: () => selectChain,
		orderBy: () => selectChain,
		limit: () => selectChain,
		then: (resolve: (value: unknown) => unknown) => selectRows().then(resolve),
	};
	const writeChain: any = {
		set: updateSet,
		where: () => writeChain,
		returning: () => ({
			then: (resolve: (value: unknown) => unknown) =>
				returningRows().then(resolve),
		}),
		then: (resolve: (value: unknown) => unknown) =>
			returningRows().then(resolve),
	};
	const insertChain: any = {
		values: insertValues,
		returning: () => ({
			then: (resolve: (value: unknown) => unknown) =>
				returningRows().then(resolve),
		}),
	};
	return {
		mockSelectRows: selectRows,
		mockReturningRows: returningRows,
		mockInsertValues: insertValues,
		mockUpdateSet: updateSet,
		mockDb: {
			select: vi.fn(() => selectChain),
			insert: vi.fn(() => insertChain),
			update: vi.fn(() => writeChain),
		},
	};
});

vi.mock("#/db", () => ({ db: mockDb }));

import {
	createApiClient,
	deleteApiClient,
	getApiClientById,
	getSigningSecret,
	listApiClients,
	rotateApiClientSecret,
	touchLastUsedAt,
	updateApiClient,
	verifyClientCredentials,
} from "#/services/api-client/api-client.server";

/** 一行凭证记录 */
function row(overrides: Record<string, unknown> = {}) {
	return {
		id: "app-1",
		name: "合同系统",
		description: null,
		clientId: "apc_0123456789abcdef01234567",
		clientSecret: "acs_0123456789abcdef0123456789abcdef",
		clientType: "user" as const,
		clientUserId: "u-1",
		isEnabled: true,
		lastUsedAt: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
		deletedAt: null,
		...overrides,
	};
}

beforeEach(() => {
	vi.clearAllMocks();
	mockSelectRows.mockResolvedValue([]);
	mockReturningRows.mockResolvedValue([]);
});

describe("createApiClient", () => {
	it("生成 apc_/acs_ 凭证并只返回一次明文", async () => {
		mockReturningRows.mockResolvedValue([{ id: "app-1" }]);

		const result = await createApiClient({
			name: "合同系统",
			clientType: "user",
			clientUserId: "u-1",
		});

		expect(result.id).toBe("app-1");
		expect(result.clientId.startsWith("apc_")).toBe(true);
		expect(result.clientId).toHaveLength(28);
		expect(result.clientSecret.startsWith("acs_")).toBe(true);
		expect(result.clientSecret).toHaveLength(36);
		const [values] = mockInsertValues.mock.calls[0] as unknown as [
			Record<string, unknown>,
		];
		expect(values.clientType).toBe("user");
		expect(values.clientUserId).toBe("u-1");
		expect(values.clientSecret).toBe(result.clientSecret);
	});

	it("应用令牌不绑定用户", async () => {
		mockReturningRows.mockResolvedValue([{ id: "app-2" }]);
		await createApiClient({ name: "对接", clientType: "application" });
		const [values] = mockInsertValues.mock.calls[0] as unknown as [
			Record<string, unknown>,
		];
		expect(values.clientUserId).toBeNull();
	});

	it("用户令牌缺绑定用户直接拒绝", async () => {
		await expect(
			createApiClient({ name: "无主", clientType: "user" }),
		).rejects.toThrow("用户令牌必须指定绑定用户");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});
});

describe("rotateApiClientSecret", () => {
	it("更新成功返回新密钥", async () => {
		mockReturningRows.mockResolvedValue([{ id: "app-1" }]);
		const result = await rotateApiClientSecret("app-1");
		expect(result?.clientSecret.startsWith("acs_")).toBe(true);
	});

	it("应用不存在（软删）返回 null", async () => {
		mockReturningRows.mockResolvedValue([]);
		expect(await rotateApiClientSecret("missing")).toBeNull();
	});
});

describe("listApiClients", () => {
	it("只返回密钥前缀", async () => {
		mockSelectRows.mockResolvedValue([row()]);
		const [view] = await listApiClients({ clientType: "user", ownerId: "u-1" });
		expect(view.clientSecretPrefix).toBe("acs_0123");
		expect(view).not.toHaveProperty("clientSecret");
		expect(view.clientId).toBe("apc_0123456789abcdef01234567");
	});

	it("空结果返回空数组", async () => {
		expect(await listApiClients({})).toEqual([]);
	});
});

describe("verifyClientCredentials", () => {
	it("secret 不匹配返回 null", async () => {
		mockSelectRows.mockResolvedValue([row()]);
		expect(await verifyClientCredentials("apc_x", "acs_wrong")).toBeNull();
	});

	it("命中且启用返回凭证行", async () => {
		const record = row();
		mockSelectRows.mockResolvedValue([record]);
		const result = await verifyClientCredentials(
			record.clientId,
			record.clientSecret,
		);
		expect(result?.id).toBe("app-1");
	});

	it("空值直接返回 null 且不查库", async () => {
		expect(await verifyClientCredentials("", "")).toBeNull();
		expect(mockDb.select).not.toHaveBeenCalled();
	});
});

describe("getApiClientById", () => {
	it("无记录返回 null", async () => {
		expect(await getApiClientById("missing")).toBeNull();
	});

	it("返回原始行（含停用态）", async () => {
		mockSelectRows.mockResolvedValue([row({ isEnabled: false })]);
		const result = await getApiClientById("app-1");
		expect(result?.isEnabled).toBe(false);
	});
});

describe("getSigningSecret", () => {
	it("未传 appId 直接返回 null", async () => {
		expect(await getSigningSecret(null)).toBeNull();
		expect(mockDb.select).not.toHaveBeenCalled();
	});

	it("返回 client_secret 作为签名密钥", async () => {
		const record = row();
		mockSelectRows.mockResolvedValue([{ clientSecret: record.clientSecret }]);
		expect(await getSigningSecret("app-1")).toBe(record.clientSecret);
	});
});

describe("updateApiClient / deleteApiClient / touchLastUsedAt", () => {
	/** 取第 n 次 update 的 set 入参 */
	function setOf(call: number): Record<string, unknown> {
		const [values] = mockUpdateSet.mock.calls[call] as unknown as [
			Record<string, unknown>,
		];
		return values;
	}

	it("更新只写传入字段", async () => {
		await updateApiClient({ id: "app-1", name: "新名称" });
		expect(setOf(0)).toMatchObject({ name: "新名称" });
	});

	it("删除走软删 + 停用", async () => {
		await deleteApiClient("app-1");
		expect(setOf(0)).toMatchObject({ isEnabled: false });
	});

	it("刷新最近使用时间写库", async () => {
		await touchLastUsedAt("app-1");
		expect(mockDb.update).toHaveBeenCalled();
	});
});
