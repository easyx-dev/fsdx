/**
 * 客户端用户管理测试：CRUD 操作与部门归属
 */

import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearNamespace } from "#/shared-services/cache";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("bcryptjs", () => ({
	default: {
		hash: vi.fn().mockResolvedValue("mocked_hash"),
	},
}));

const { mockDb, mockRows } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
		offset: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});

	/** 既可 await 又可继续链式调用的写法（drizzle 的 where 既能收尾也能接 returning） */
	const awaitable = (extra: Record<string, unknown> = {}) =>
		Object.assign(Promise.resolve([]), extra);

	const dbMock: any = {
		$count: vi.fn(),
		select: vi.fn((..._args: unknown[]) => chain),
		insert: vi.fn(() => ({
			values: vi.fn(() =>
				awaitable({
					returning: vi.fn().mockResolvedValue([]),
					onConflictDoNothing: vi.fn(() =>
						awaitable({ returning: vi.fn().mockResolvedValue([]) }),
					),
				}),
			),
		})),
		update: vi.fn(() => ({
			set: vi.fn(() => ({
				where: vi.fn(() =>
					awaitable({ returning: vi.fn().mockResolvedValue([]) }),
				),
			})),
		})),
		delete: vi.fn(() => ({
			where: vi.fn(() =>
				awaitable({ returning: vi.fn().mockResolvedValue([]) }),
			),
		})),
	};
	// 事务直接以 mockDb 作为 tx，既有用例的 insert/update 打桩继续有效
	dbMock.transaction = vi.fn(async (callback: (tx: unknown) => unknown) =>
		callback(dbMock),
	);

	return { mockRows: rows, mockDb: dbMock };
});
vi.mock("#/db", () => ({ db: mockDb }));

import { clientDeptCache } from "#/services/client-dept/client-dept.cache";
import { clientOrgCache } from "#/services/client-org/client-org.cache";

import {
	assignUsersToDept,
	createClientUser,
	deleteClientUser,
	getClientUser,
	getClientUserList,
	removeUsersFromDept,
	resetClientPassword,
	setClientUserHooks,
	setUserPrimaryDept,
	updateClientUser,
} from "#/services/client-user/client-user.server";

/** 部门行构造器 */
function deptRow(partial: {
	id: string;
	orgId?: string;
	parentId?: string | null;
	name?: string;
	code?: string;
	path?: string;
}) {
	const { id } = partial;
	return {
		id,
		orgId: partial.orgId ?? "o-1",
		parentId: partial.parentId ?? null,
		name: partial.name ?? id,
		code: partial.code ?? id,
		sortOrder: 0,
		path: partial.path ?? `/${id}/`,
		leaderUserId: null,
		description: null,
		createdAt: new Date("2026-01-01T00:00:00Z"),
		updatedAt: new Date("2026-01-01T00:00:00Z"),
	};
}

beforeEach(async () => {
	vi.clearAllMocks();
	await clearNamespace(clientDeptCache);
	await clearNamespace(clientOrgCache);
	mockRows.mockReset().mockResolvedValue([]);
});

describe("getClientUserList", () => {
	const userRows = [
		{
			id: "u1",
			username: "user1",
			email: "user1@test.com",
			clientRoleIds: ["cr-1"],
			status: "active",
			emailVerified: false,
			createdAt: new Date("2024-01-01"),
		},
		{
			id: "u2",
			username: "user2",
			email: "user2@test.com",
			clientRoleIds: [],
			status: "active",
			emailVerified: true,
			createdAt: new Date("2024-01-02"),
		},
	];

	const emptyDeptFields = {
		deptIds: [],
		primaryDeptId: null,
		deptNames: [],
		primaryDeptName: null,
		orgName: null,
	};

	it("返回用户列表和总数", async () => {
		// 分页查询返回用户行，随后角色名称查询返回角色行，再查部门归属（此处为空）
		mockRows
			.mockResolvedValueOnce(userRows)
			.mockResolvedValueOnce([{ id: "cr-1", name: "会员" }]);
		mockDb.$count.mockResolvedValue(2);

		const result = await getClientUserList({ page: 1, pageSize: 20 });

		expect(result.records).toEqual([
			{ ...userRows[0], roleNames: ["会员"], ...emptyDeptFields },
			{ ...userRows[1], roleNames: [], ...emptyDeptFields },
		]);
		expect(result.total).toBe(2);
		expect(result.page).toBe(1);
		expect(result.pageSize).toBe(20);
	});

	it("关键词搜索按 username 和 email 过滤", async () => {
		mockRows
			.mockResolvedValueOnce([userRows[0]])
			.mockResolvedValueOnce([{ id: "cr-1", name: "会员" }]);
		mockDb.$count.mockResolvedValue(1);

		const result = await getClientUserList({
			page: 1,
			pageSize: 20,
			keyword: "user1",
		});

		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
	});

	it("解析主部门名与所属组织名", async () => {
		mockRows
			.mockResolvedValueOnce([userRows[0]])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{ userId: "u1", deptId: "d-1", isPrimary: false },
				{ userId: "u1", deptId: "d-2", isPrimary: true },
			])
			.mockResolvedValueOnce([
				deptRow({ id: "d-1", name: "前端组" }),
				deptRow({ id: "d-2", name: "架构组" }),
			])
			.mockResolvedValueOnce([]);
		mockDb.$count.mockResolvedValue(1);

		const result = await getClientUserList({ page: 1, pageSize: 20 });
		const record = result.records[0];

		expect(record?.deptIds).toEqual(["d-1", "d-2"]);
		expect(record?.primaryDeptId).toBe("d-2");
		expect(record?.primaryDeptName).toBe("架构组");
		expect(record?.deptNames).toEqual(["前端组", "架构组"]);
	});

	it("按部门筛选时先展开子树再查用户", async () => {
		mockRows
			.mockResolvedValueOnce([
				deptRow({ id: "a", path: "/a/" }),
				deptRow({ id: "b", parentId: "a", path: "/a/b/" }),
			])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([]);
		mockDb.$count.mockResolvedValue(0);

		const result = await getClientUserList({
			deptId: "a",
			includeSubDepts: true,
			page: 1,
			pageSize: 20,
		});

		// 首个查询被子树展开消费：若未展开，部门行会被当成用户行返回
		expect(result.records).toEqual([]);
		expect(result.total).toBe(0);
	});
});

describe("getClientUser", () => {
	it("找到用户时返回用户记录", async () => {
		const mockUser = {
			id: "u1",
			username: "testuser",
			email: "test@test.com",
		};
		mockRows.mockResolvedValue([mockUser]);

		const result = await getClientUser("u1");

		expect(result).toEqual(mockUser);
	});

	it("用户不存在时返回 undefined", async () => {
		mockRows.mockResolvedValue([]);

		const result = await getClientUser("不存在");

		expect(result).toBeUndefined();
	});

	it("详情投影不含 passwordHash", async () => {
		mockRows.mockResolvedValue([]);

		await getClientUser("u1");

		const projection = mockDb.select.mock.calls[0][0] as Record<
			string,
			unknown
		>;
		expect(projection).toBeDefined();
		expect(Object.keys(projection)).not.toContain("passwordHash");
	});
});

describe("createClientUser", () => {
	it("创建用户并返回用户记录", async () => {
		const mockRecord = {
			id: "u1",
			username: "newuser",
			email: "new@test.com",
			status: "active",
		};
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi.fn().mockResolvedValue([mockRecord]),
			})),
		});

		const result = await createClientUser({
			username: "newuser",
			email: "new@test.com",
			password: "secret123",
		});

		expect(result).toEqual(mockRecord);
		expect(bcrypt.hash).toHaveBeenCalledWith("secret123", 12);
	});

	it("插入记录时 status 默认为 active", async () => {
		const mockRecord = {
			id: "u1",
			username: "newuser",
			email: "new@test.com",
			status: "active",
		};
		const valuesSpy = vi.fn(() => ({
			returning: vi.fn().mockResolvedValue([mockRecord]),
		}));
		mockDb.insert.mockReturnValue({ values: valuesSpy });

		await createClientUser({
			username: "newuser",
			email: "new@test.com",
			password: "secret123",
		});

		expect(valuesSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				username: "newuser",
				email: "new@test.com",
				status: "active",
				passwordHash: "mocked_hash",
			}),
		);
	});

	it("返回投影不含 passwordHash", async () => {
		const returningSpy = vi.fn((..._args: unknown[]) => Promise.resolve([]));
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({ returning: returningSpy })),
		});

		await createClientUser({
			username: "newuser",
			email: "new@test.com",
			password: "secret123",
		});

		const projection = returningSpy.mock.calls[0][0] as Record<string, unknown>;
		expect(projection).toBeDefined();
		expect(Object.keys(projection)).not.toContain("passwordHash");
	});

	it("允许不指定部门（归属可选）", async () => {
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi
					.fn()
					.mockResolvedValue([{ id: "u1", username: "newuser" }]),
			})),
		});

		const result = await createClientUser({
			username: "newuser",
			email: "new@test.com",
			password: "secret123",
			deptIds: [],
		});

		expect(result).toEqual({ id: "u1", username: "newuser" });
		// 仅唯一性预检查询，未写归属关联表
		expect(mockDb.select).toHaveBeenCalledTimes(1);
		expect(mockDb.insert).toHaveBeenCalledTimes(1);
	});

	it("部门归属写入关联表并默认第一个为主部门", async () => {
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([deptRow({ id: "d-1" }), deptRow({ id: "d-2" })]);
		const insertCalls: unknown[] = [];
		mockDb.insert.mockImplementation((_table: unknown) => ({
			values: vi.fn((values: unknown) => {
				insertCalls.push(values);
				const awaited: any = Promise.resolve([
					{ id: "u1", username: "newuser" },
				]);
				awaited.returning = vi
					.fn()
					.mockResolvedValue([{ id: "u1", username: "newuser" }]);
				awaited.onConflictDoNothing = vi.fn(() => {
					const next: any = Promise.resolve([]);
					next.returning = vi.fn().mockResolvedValue([]);
					return next;
				});
				return awaited;
			}),
		}));

		await createClientUser({
			username: "newuser",
			email: "new@test.com",
			password: "secret123",
			deptIds: ["d-1", "d-2"],
		});

		// 第二次 insert 是关联表，主部门默认取部门集合第一个
		expect(insertCalls[1]).toEqual([
			{ userId: "u1", deptId: "d-1" },
			{ userId: "u1", deptId: "d-2" },
		]);
	});

	it("部门跨组织时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				deptRow({ id: "d-1", orgId: "o-1" }),
				deptRow({ id: "d-2", orgId: "o-2" }),
			]);

		await expect(
			createClientUser({
				username: "newuser",
				email: "new@test.com",
				password: "secret123",
				deptIds: ["d-1", "d-2"],
			}),
		).rejects.toThrow("一个用户的部门必须属于同一组织");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("主部门不在部门集合内时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([deptRow({ id: "d-1" })]);

		await expect(
			createClientUser({
				username: "newuser",
				email: "new@test.com",
				password: "secret123",
				deptIds: ["d-1"],
				primaryDeptId: "d-2",
			}),
		).rejects.toThrow("主部门必须是该用户所属部门之一");
	});

	it("邮箱已被占用时拒绝创建", async () => {
		mockRows.mockResolvedValue([
			{ username: "other", email: "new@test.com", deletedAt: null },
		]);

		await expect(
			createClientUser({
				username: "newuser",
				email: "new@test.com",
				password: "secret123",
			}),
		).rejects.toThrow("邮箱「new@test.com」已被其他账号使用");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("用户名已被占用时拒绝创建", async () => {
		mockRows.mockResolvedValue([
			{ username: "newuser", email: "other@test.com", deletedAt: null },
		]);

		await expect(
			createClientUser({
				username: "newuser",
				email: "new@test.com",
				password: "secret123",
			}),
		).rejects.toThrow("用户名「newuser」已被其他账号使用");
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("已注销账号仍占用邮箱时明确提示", async () => {
		mockRows.mockResolvedValue([
			{ username: "old", email: "new@test.com", deletedAt: new Date() },
		]);

		await expect(
			createClientUser({
				username: "newuser",
				email: "new@test.com",
				password: "secret123",
			}),
		).rejects.toThrow("邮箱「new@test.com」已被已注销账号使用");
	});

	it("并发撞唯一约束时翻译为业务文案", async () => {
		// 预检通过后另一请求抢先写入同一邮箱：由数据库约束兜底
		mockDb.insert.mockImplementation(() => {
			throw Object.assign(new Error("Failed query"), {
				cause: { code: "23505", constraint: "client_user_email_key" },
			});
		});

		await expect(
			createClientUser({
				username: "newuser",
				email: "new@test.com",
				password: "secret123",
			}),
		).rejects.toThrow("邮箱「new@test.com」已被其他账号使用");
	});
});

describe("updateClientUser", () => {
	it("部分更新用户名", async () => {
		const mockRecord = {
			id: "u1",
			username: "updated_name",
			email: "test@test.com",
		};
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([mockRecord]),
				})),
			})),
		});

		const result = await updateClientUser("u1", { username: "updated_name" });

		expect(result).toEqual(mockRecord);
	});

	it("部分更新邮箱和状态", async () => {
		const mockRecord = {
			id: "u1",
			username: "test",
			email: "updated@test.com",
			status: "disabled",
		};
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([mockRecord]),
				})),
			})),
		});

		const result = await updateClientUser("u1", {
			email: "updated@test.com",
			status: "disabled",
		});

		expect(result).toEqual(mockRecord);
	});

	it("更新邮箱验证状态", async () => {
		const mockRecord = {
			id: "u1",
			username: "test",
			email: "test@test.com",
			emailVerified: true,
		};
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([mockRecord]),
				})),
			})),
		});

		const result = await updateClientUser("u1", { emailVerified: true });

		expect(result).toEqual(mockRecord);
	});

	it("更新角色为无效角色时抛出错误", async () => {
		mockRows.mockResolvedValue([{ id: "cr-1", name: "会员" }]);

		await expect(
			updateClientUser("u1", { clientRoleIds: ["cr-ghost"] }),
		).rejects.toThrow("存在无效或已删除的角色");
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("更新为已被占用的邮箱时拒绝", async () => {
		mockRows.mockResolvedValue([
			{ username: "other", email: "taken@test.com", deletedAt: null },
		]);

		await expect(
			updateClientUser("u1", { email: "taken@test.com" }),
		).rejects.toThrow("邮箱「taken@test.com」已被其他账号使用");
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("返回投影不含 passwordHash", async () => {
		const returningSpy = vi.fn((..._args: unknown[]) => Promise.resolve([]));
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({ returning: returningSpy })),
			})),
		});

		await updateClientUser("u1", { username: "renamed" });

		const projection = returningSpy.mock.calls[0][0] as Record<string, unknown>;
		expect(projection).toBeDefined();
		expect(Object.keys(projection)).not.toContain("passwordHash");
	});

	it("给出 deptIds 时整体替换部门归属", async () => {
		mockRows
			.mockResolvedValueOnce([deptRow({ id: "d-1" })])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([{ deptId: "d-1" }, { deptId: "d-2" }]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await updateClientUser("u1", { deptIds: ["d-1"] });

		// 用户更新 + 清主部门标记 + 置主部门 = 3 次 update
		expect(mockDb.update).toHaveBeenCalledTimes(3);
		// d-2 不在集合内，应被关联表删除
		expect(mockDb.delete).toHaveBeenCalledTimes(1);
	});

	it("未显式给主部门时保留原主部门", async () => {
		mockRows
			.mockResolvedValueOnce([deptRow({ id: "d-1" }), deptRow({ id: "d-2" })])
			.mockResolvedValueOnce([{ deptId: "d-2" }])
			.mockResolvedValueOnce([{ deptId: "d-1" }, { deptId: "d-2" }]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await updateClientUser("u1", { deptIds: ["d-1", "d-2"] });

		// 主部门标记仍指向原主部门 d-2，不会漂移到集合第一个
		expect(mockDb.update).toHaveBeenCalledTimes(3);
	});

	it("deptIds 为空数组即可清空归属", async () => {
		mockRows.mockResolvedValueOnce([]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await updateClientUser("u1", { deptIds: [] });

		expect(mockDb.delete).toHaveBeenCalledTimes(1);
		// 清空后不再补主部门，仅剩用户更新 + 清主标记
		expect(mockDb.update).toHaveBeenCalledTimes(2);
	});
});

describe("deleteClientUser", () => {
	it("用户不存在时返回 false", async () => {
		mockRows.mockResolvedValue([]);

		const result = await deleteClientUser("不存在");

		expect(result).toBe(false);
	});

	it("软删除成功返回 true", async () => {
		mockRows.mockResolvedValue([
			{
				id: "u1",
				username: "deleteme",
			},
		]);

		const result = await deleteClientUser("u1");

		expect(result).toBe(true);
	});

	it("注销用户时一并清理部门归属行与负责人身份", async () => {
		mockRows.mockResolvedValue([{ id: "u1", username: "deleteme" }]);

		await deleteClientUser("u1");

		// 残留归属会让部门永远删不掉，故物理清理
		expect(mockDb.delete).toHaveBeenCalledTimes(1);
		// 用户更新 + 清部门负责人 + 清下属直属上级 = 3 次 update
		expect(mockDb.update).toHaveBeenCalledTimes(3);
	});
});

describe("resetClientPassword", () => {
	it("重置密码成功返回 true", async () => {
		const mockRecord = {
			id: "u1",
			username: "testuser",
		};
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([mockRecord]),
				})),
			})),
		});

		const result = await resetClientPassword("u1", "newpass123");

		expect(result).toBe(true);
		expect(bcrypt.hash).toHaveBeenCalledWith("newpass123", 12);
	});

	it("用户不存在时返回 false", async () => {
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([]),
				})),
			})),
		});
		// update.returning 默认返回空数组，表示用户不存在或已删除
		const result = await resetClientPassword("不存在", "newpass123");

		expect(result).toBe(false);
		expect(bcrypt.hash).toHaveBeenCalledWith("newpass123", 12);
	});
});

describe("assignUsersToDept", () => {
	it("已有归属跨组织时列出用户名拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([deptRow({ id: "d-1", orgId: "o-1" })])
			.mockResolvedValueOnce([{ id: "u1", username: "user1" }])
			.mockResolvedValueOnce([{ userId: "u1", orgId: "o-2" }]);

		await expect(assignUsersToDept("d-1", ["u1"])).rejects.toThrow(
			"以下用户已归属其他组织，不能加入：user1",
		);
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("存在无效用户时拒绝", async () => {
		mockRows
			.mockResolvedValueOnce([deptRow({ id: "d-1" })])
			.mockResolvedValueOnce([]);

		await expect(assignUsersToDept("d-1", ["u1"])).rejects.toThrow(
			"存在无效或已删除的用户",
		);
	});

	it("无主部门者以本次部门作为主部门", async () => {
		mockRows
			.mockResolvedValueOnce([deptRow({ id: "d-1" })])
			.mockResolvedValueOnce([{ id: "u1", username: "user1" }])
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([]);
		mockDb.insert.mockReturnValue({
			values: vi.fn(() =>
				Object.assign(Promise.resolve([]), {
					onConflictDoNothing: vi.fn(() =>
						Object.assign(Promise.resolve([]), {
							returning: vi.fn().mockResolvedValue([{ userId: "u1" }]),
						}),
					),
				}),
			),
		});

		const result = await assignUsersToDept("d-1", ["u1"]);

		expect(result).toEqual({ added: 1 });
		// 关联表插入 + 置主部门
		expect(mockDb.insert).toHaveBeenCalledTimes(1);
		expect(mockDb.update).toHaveBeenCalledTimes(1);
	});

	it("部门不存在时拒绝", async () => {
		await expect(assignUsersToDept("missing", ["u1"])).rejects.toThrow(
			"部门不存在或已删除",
		);
	});
});

describe("removeUsersFromDept", () => {
	it("主部门被移出时升剩余归属中最早加入的一个", async () => {
		mockRows
			.mockResolvedValueOnce([{ userId: "u1" }])
			.mockResolvedValueOnce([{ deptId: "d-2" }]);
		mockDb.delete.mockReturnValue({
			where: vi.fn(() =>
				Object.assign(Promise.resolve([]), {
					returning: vi.fn().mockResolvedValue([{ userId: "u1" }]),
				}),
			),
		});

		const result = await removeUsersFromDept("d-1", ["u1"]);

		expect(result).toEqual({ removed: 1, promoted: 1 });
		expect(mockDb.update).toHaveBeenCalledTimes(1);
	});

	it("主部门未受影响时不提升", async () => {
		mockRows.mockResolvedValueOnce([]);
		mockDb.delete.mockReturnValue({
			where: vi.fn(() =>
				Object.assign(Promise.resolve([]), {
					returning: vi.fn().mockResolvedValue([{ userId: "u1" }]),
				}),
			),
		});

		const result = await removeUsersFromDept("d-2", ["u1"]);

		expect(result).toEqual({ removed: 1, promoted: 0 });
		expect(mockDb.update).not.toHaveBeenCalled();
	});
});

describe("setUserPrimaryDept", () => {
	it("用户不属于该部门时拒绝", async () => {
		mockRows.mockResolvedValueOnce([]);

		await expect(setUserPrimaryDept("u1", "d-1")).rejects.toThrow(
			"该用户不属于此部门",
		);
	});

	it("成功切换主部门", async () => {
		mockRows.mockResolvedValueOnce([{ id: "ud-1" }]);

		await setUserPrimaryDept("u1", "d-1");

		// 先全清再置一，避免部分唯一索引冲突
		expect(mockDb.update).toHaveBeenCalledTimes(2);
	});
});

describe("setClientUserHooks", () => {
	beforeEach(() => {
		// hooks 是模块级状态，逐用例清空避免串用
		setClientUserHooks({});
	});

	it("角色分配变更时触发 onUserAccessChanged", async () => {
		const onUserAccessChanged = vi.fn();
		setClientUserHooks({ onUserAccessChanged });
		mockRows.mockResolvedValue([{ id: "cr-1" }]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await updateClientUser("u1", { clientRoleIds: ["cr-1"] });

		expect(onUserAccessChanged).toHaveBeenCalledTimes(1);
	});

	it("仅改用户名等非数据范围字段时不触发", async () => {
		const onUserAccessChanged = vi.fn();
		setClientUserHooks({ onUserAccessChanged });
		mockRows.mockResolvedValue([]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await updateClientUser("u1", { username: "renamed" });

		expect(onUserAccessChanged).not.toHaveBeenCalled();
	});

	it("更新未命中记录时不触发", async () => {
		const onUserAccessChanged = vi.fn();
		setClientUserHooks({ onUserAccessChanged });
		mockRows.mockResolvedValue([{ id: "cr-1" }]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([]),
				})),
			})),
		});

		await updateClientUser("u1", { clientRoleIds: ["cr-1"] });

		expect(onUserAccessChanged).not.toHaveBeenCalled();
	});

	it("重复注入时覆盖而非累积", async () => {
		const first = vi.fn();
		const second = vi.fn();
		setClientUserHooks({ onUserAccessChanged: first });
		setClientUserHooks({ onUserAccessChanged: second });
		mockRows.mockResolvedValue([{ id: "cr-1" }]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await updateClientUser("u1", { clientRoleIds: ["cr-1"] });

		expect(second).toHaveBeenCalledTimes(1);
		expect(first).not.toHaveBeenCalled();
	});

	it("未注入 hooks 时更新不报错", async () => {
		mockRows.mockResolvedValue([{ id: "cr-1" }]);
		mockDb.update.mockReturnValue({
			set: vi.fn(() => ({
				where: vi.fn(() => ({
					returning: vi.fn().mockResolvedValue([{ id: "u1" }]),
				})),
			})),
		});

		await expect(
			updateClientUser("u1", { clientRoleIds: ["cr-1"] }),
		).resolves.toEqual({ id: "u1" });
	});
});
