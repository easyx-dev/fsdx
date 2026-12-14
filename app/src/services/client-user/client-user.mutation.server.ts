/**
 * 客户端用户写路径：新建 / 编辑 / 删除、密码重置与部门归属调整
 *
 * 写操作以「账号 + 归属」为单位落库（同事务），并对用户名 / 邮箱 / 负责人等
 * 语义约束做前置校验；变更后按影响面失效用户缓存与数据范围钩子。
 */
import bcrypt from "bcryptjs";
import { and, asc, eq, inArray, isNull, ne, or, type SQL } from "drizzle-orm";
import { db } from "#/db/index";
import {
	clientDept,
	clientRole,
	clientUser,
	clientUserDept,
} from "#/db/schema";
import { verifyCaptchaForUser } from "#/services/captcha/captcha.server";
import { clearClientUserCache } from "#/services/client-auth/client-auth.server";
import {
	assertClientDeptExists,
	clearClientDeptCache,
} from "#/services/client-dept/client-dept.server";
import { logger } from "#/shared-services/logger";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import {
	assertAssignableToDept,
	resolveMembership,
	resolveMembershipForUpdate,
	syncUserDeptMemberships,
} from "./client-user.membership.server";
import { clientUserSafeCols, getClientUser } from "./client-user.query.server";
import type {
	ClientUserHooks,
	CreateClientUserInput,
	UpdateClientUserInput,
} from "./client-user.types.server";

let hooks: ClientUserHooks = {};

/** 注入宿主能力（幂等覆盖，不累积） */
export function setClientUserHooks(next: ClientUserHooks): void {
	hooks = next;
}

/** 校验客户端角色 id 均存在且未软删除，防止写入失效角色 */
async function assertClientRolesExist(roleIds: string[]): Promise<void> {
	if (roleIds.length === 0) return;
	const roles = await db
		.select()
		.from(clientRole)
		.where(and(inArray(clientRole.id, roleIds), isNull(clientRole.deletedAt)));
	const found = new Set(roles.map((r) => r.id));
	const invalid = roleIds.filter((id) => !found.has(id));
	if (invalid.length > 0) {
		throw new Error("存在无效或已删除的角色");
	}
}

/**
 * 校验用户名 / 邮箱未被占用（二者都是登录标识，表上为全局唯一约束）
 *
 * 查询刻意不过滤软删除：唯一约束覆盖已注销行，账号注销后仍占着原用户名 / 邮箱，
 * 若只按未删除行判断，管理员在列表里看不到冲突账号却始终无法创建。命中已注销账号时
 * 提示中明说，避免反复重试。并发下预检仍可能漏判，由 `translateClientUserConflict` 兜底。
 */
async function assertClientUserIdentityAvailable(
	input: { username?: string; email?: string },
	excludeId?: string,
): Promise<void> {
	const conditions: SQL[] = [];
	if (input.username !== undefined) {
		conditions.push(eq(clientUser.username, input.username));
	}
	if (input.email !== undefined) {
		conditions.push(eq(clientUser.email, input.email));
	}
	if (conditions.length === 0) return;

	const identityMatch = or(...conditions);
	const where = excludeId
		? and(identityMatch, ne(clientUser.id, excludeId))
		: identityMatch;
	const rows = await db
		.select({
			username: clientUser.username,
			email: clientUser.email,
			deletedAt: clientUser.deletedAt,
		})
		.from(clientUser)
		.where(where);

	const emailConflict =
		input.email === undefined
			? undefined
			: rows.find((row) => row.email === input.email);
	if (emailConflict) {
		const owner = emailConflict.deletedAt ? "已注销账号" : "其他账号";
		throw new Error(`邮箱「${input.email}」已被${owner}使用`);
	}
	const usernameConflict =
		input.username === undefined
			? undefined
			: rows.find((row) => row.username === input.username);
	if (usernameConflict) {
		const owner = usernameConflict.deletedAt ? "已注销账号" : "其他账号";
		throw new Error(`用户名「${input.username}」已被${owner}使用`);
	}
}

/**
 * 把唯一约束冲突翻译成业务文案：预检与写入之间存在窗口，并发创建同邮箱 / 用户名时
 * 仍会撞库，裸 SQL 错误不能直接抛给管理端
 */
function translateClientUserConflict(
	error: unknown,
	input: { username?: string; email?: string },
): never {
	const cause = (error as { cause?: { code?: string; constraint?: string } })
		?.cause;
	if (cause?.code === "23505") {
		if (cause.constraint === "client_user_email_key" && input.email) {
			throw new Error(`邮箱「${input.email}」已被其他账号使用`);
		}
		if (cause.constraint === "client_user_username_key" && input.username) {
			throw new Error(`用户名「${input.username}」已被其他账号使用`);
		}
	}
	throw error;
}

/**
 * 校验直属上级：必须存在、在用，且不能指向自己
 * 不校验成环（A→B→A）：汇报线的环由人工维护避免，审批解析时按层级兜底。
 */
async function assertClientLeaderValid(
	leaderUserId: string | null,
	selfId: string | null,
): Promise<void> {
	if (!leaderUserId) return;
	if (selfId && leaderUserId === selfId) {
		throw new Error("直属上级不能是自己");
	}
	const [leader] = await db
		.select({ id: clientUser.id, status: clientUser.status })
		.from(clientUser)
		.where(
			and(eq(clientUser.id, leaderUserId), notDeleted(clientUser.deletedAt)),
		)
		.limit(1);
	if (!leader) throw new Error("直属上级不存在或已注销");
	if (leader.status !== "active") throw new Error("直属上级账号已停用");
}

export async function createClientUser(input: CreateClientUserInput) {
	const roleIds = input.clientRoleIds ?? [];
	await assertClientUserIdentityAvailable({
		username: input.username,
		email: input.email,
	});
	await assertClientRolesExist(roleIds);
	await assertClientLeaderValid(input.leaderUserId ?? null, null);
	const membership = await resolveMembership(
		input.deptIds ?? [],
		input.primaryDeptId,
	);
	const passwordHash = await bcrypt.hash(input.password, 12);

	// 用户与部门归属同事务落库：归属失败不应留下「半配置」的账号
	try {
		return await db.transaction(async (tx) => {
			const [record] = await tx
				.insert(clientUser)
				.values({
					username: input.username,
					email: input.email,
					passwordHash,
					status: "active",
					clientRoleIds: roleIds,
					leaderUserId: input.leaderUserId ?? null,
				})
				.returning(clientUserSafeCols);
			if (record && membership.deptIds.length > 0) {
				await syncUserDeptMemberships(tx, record.id, membership);
			}
			return record;
		});
	} catch (error) {
		translateClientUserConflict(error, input);
	}
}

export async function updateClientUser(
	id: string,
	input: UpdateClientUserInput,
) {
	if (input.username !== undefined || input.email !== undefined) {
		await assertClientUserIdentityAvailable(
			{ username: input.username, email: input.email },
			id,
		);
	}
	if (input.clientRoleIds !== undefined) {
		await assertClientRolesExist(input.clientRoleIds);
	}
	if (input.leaderUserId !== undefined) {
		await assertClientLeaderValid(input.leaderUserId, id);
	}

	// deptIds 给出即整体替换归属；仅给主部门时走单独的主部门切换
	const membership =
		input.deptIds !== undefined
			? await resolveMembershipForUpdate(id, input.deptIds, input.primaryDeptId)
			: null;

	const setData: Partial<typeof clientUser.$inferInsert> = {
		updatedAt: new Date(),
	};
	if (input.username !== undefined) setData.username = input.username;
	if (input.email !== undefined) setData.email = input.email;
	if (input.status !== undefined) setData.status = input.status;
	if (input.emailVerified !== undefined) {
		setData.emailVerified = input.emailVerified;
	}
	if (input.clientRoleIds !== undefined) {
		setData.clientRoleIds = input.clientRoleIds;
	}
	if (input.leaderUserId !== undefined) {
		setData.leaderUserId = input.leaderUserId;
	}

	const record = await db
		.transaction(async (tx) => {
			const [row] = await tx
				.update(clientUser)
				.set(setData)
				.where(and(eq(clientUser.id, id), notDeleted(clientUser.deletedAt)))
				.returning(clientUserSafeCols);
			if (row && membership) await syncUserDeptMemberships(tx, id, membership);
			return row;
		})
		.catch((error) => translateClientUserConflict(error, input));

	if (record) {
		// 状态或角色分配变更时清除缓存，避免返回已禁用用户或过期角色列表
		if (input.status !== undefined || input.clientRoleIds !== undefined) {
			await clearClientUserCache(id);
		}
		if (input.deptIds === undefined && input.primaryDeptId) {
			await setUserPrimaryDept(id, input.primaryDeptId);
		}
		// 角色或部门归属变化会改变数据范围解析结果（缓存 key 不含角色/部门）
		if (
			input.clientRoleIds !== undefined ||
			input.deptIds !== undefined ||
			input.primaryDeptId !== undefined
		) {
			hooks.onUserAccessChanged?.();
		}
	}
	return record;
}

/**
 * 批量把用户加入某部门
 *
 * 已有归属的用户必须与该部门同组织（否则「用户所属组织」失去唯一含义），
 * 冲突时逐个列出用户名拒绝；无主部门的用户以本次部门作为主部门。
 */
export async function assignUsersToDept(
	deptId: string,
	userIds: string[],
): Promise<{ added: number }> {
	const dept = await assertClientDeptExists(deptId);
	const uniqueUserIds = await assertAssignableToDept(dept, userIds);

	const result = await db.transaction(async (tx) => {
		// 已存在的归属被唯一约束吞掉，重复加入因此幂等
		const inserted = await tx
			.insert(clientUserDept)
			.values(uniqueUserIds.map((userId) => ({ userId, deptId })))
			.onConflictDoNothing()
			.returning({ userId: clientUserDept.userId });

		const primaries = await tx
			.select({ userId: clientUserDept.userId })
			.from(clientUserDept)
			.where(
				and(
					inArray(clientUserDept.userId, uniqueUserIds),
					eq(clientUserDept.isPrimary, true),
				),
			);
		const hasPrimary = new Set(primaries.map((row) => row.userId));
		const needPrimary = uniqueUserIds.filter((id) => !hasPrimary.has(id));
		if (needPrimary.length > 0) {
			await tx
				.update(clientUserDept)
				.set({ isPrimary: true, updatedAt: new Date() })
				.where(
					and(
						inArray(clientUserDept.userId, needPrimary),
						eq(clientUserDept.deptId, deptId),
					),
				);
		}

		return { added: inserted.length };
	});
	hooks.onUserAccessChanged?.();
	return result;
}

/**
 * 批量把用户移出某部门
 *
 * 被移出的部门若是主部门，则升剩余归属中最早加入的一个为主部门（无剩余则自然无主部门）；
 * 返回值供调用方提示「主部门已变更」。
 */
export async function removeUsersFromDept(
	deptId: string,
	userIds: string[],
): Promise<{ removed: number; promoted: number }> {
	const uniqueUserIds = [...new Set(userIds)];

	const result = await db.transaction(async (tx) => {
		// 先记录主部门受影响的用户，删除后无法再分辨
		const primaryOwners = await tx
			.select({ userId: clientUserDept.userId })
			.from(clientUserDept)
			.where(
				and(
					inArray(clientUserDept.userId, uniqueUserIds),
					eq(clientUserDept.deptId, deptId),
					eq(clientUserDept.isPrimary, true),
				),
			);

		const removed = await tx
			.delete(clientUserDept)
			.where(
				and(
					inArray(clientUserDept.userId, uniqueUserIds),
					eq(clientUserDept.deptId, deptId),
				),
			)
			.returning({ userId: clientUserDept.userId });

		let promoted = 0;
		for (const { userId } of primaryOwners) {
			const [next] = await tx
				.select({ deptId: clientUserDept.deptId })
				.from(clientUserDept)
				.where(eq(clientUserDept.userId, userId))
				.orderBy(asc(clientUserDept.createdAt), asc(clientUserDept.id))
				.limit(1);
			if (!next) continue;
			await tx
				.update(clientUserDept)
				.set({ isPrimary: true, updatedAt: new Date() })
				.where(
					and(
						eq(clientUserDept.userId, userId),
						eq(clientUserDept.deptId, next.deptId),
					),
				);
			promoted += 1;
		}

		return { removed: removed.length, promoted };
	});
	hooks.onUserAccessChanged?.();
	return result;
}

/** 切换某用户的主部门（须为其已归属部门之一） */
export async function setUserPrimaryDept(
	userId: string,
	deptId: string,
): Promise<void> {
	const [membership] = await db
		.select({ id: clientUserDept.id })
		.from(clientUserDept)
		.where(
			and(eq(clientUserDept.userId, userId), eq(clientUserDept.deptId, deptId)),
		)
		.limit(1);
	if (!membership) throw new Error("该用户不属于此部门");

	await db.transaction(async (tx) => {
		await tx
			.update(clientUserDept)
			.set({ isPrimary: false, updatedAt: new Date() })
			.where(eq(clientUserDept.userId, userId));
		await tx
			.update(clientUserDept)
			.set({ isPrimary: true, updatedAt: new Date() })
			.where(
				and(
					eq(clientUserDept.userId, userId),
					eq(clientUserDept.deptId, deptId),
				),
			);
	});
	hooks.onUserAccessChanged?.();
}

/** 删除客户端用户（软删除） */
export async function deleteClientUser(id: string): Promise<boolean> {
	const existing = await getClientUser(id);
	if (!existing) return false;

	await db.transaction(async (tx) => {
		await tx
			.update(clientUser)
			.set({ deletedAt: new Date() })
			.where(eq(clientUser.id, id));
		// 注销后部门归属无意义：一并物理清理关联行，避免部门删除被残留引用拦死
		await tx.delete(clientUserDept).where(eq(clientUserDept.userId, id));
		// 已注销用户不应继续挂在部门负责人上
		await tx
			.update(clientDept)
			.set({ leaderUserId: null, updatedAt: new Date() })
			.where(eq(clientDept.leaderUserId, id));
		// 下属的直属上级也不应指向已注销账号
		await tx
			.update(clientUser)
			.set({ leaderUserId: null, updatedAt: new Date() })
			.where(eq(clientUser.leaderUserId, id));
	});
	await clearClientUserCache(id);
	await clearClientDeptCache();
	hooks.onUserAccessChanged?.();
	return true;
}

export async function resetClientPassword(
	id: string,
	newPassword: string,
): Promise<boolean> {
	const passwordHash = await bcrypt.hash(newPassword, 12);
	const [record] = await db
		.update(clientUser)
		.set({ passwordHash, updatedAt: new Date() })
		.where(and(eq(clientUser.id, id), notDeleted(clientUser.deletedAt)))
		.returning();
	return !!record;
}

/** 客户端用户自助重置密码（忘记密码流程）：校验邮箱验证码后更新密码哈希并清缓存 */
export async function resetClientPasswordByEmail(
	email: string,
	captcha: string,
	password: string,
): Promise<{ success: boolean; message: string }> {
	const captchaCheck = await verifyCaptchaForUser("email", email, captcha);
	if (!captchaCheck.ok) {
		return { success: false, message: captchaCheck.message };
	}

	const [user] = await db
		.select()
		.from(clientUser)
		.where(eq(clientUser.email, email))
		.limit(1);

	if (!user || user.deletedAt) {
		return { success: false, message: "该邮箱未注册" };
	}

	if (user.status !== "active") {
		return { success: false, message: "该账号已被禁用" };
	}

	const passwordHash = await bcrypt.hash(password, 12);
	const [record] = await db
		.update(clientUser)
		.set({ passwordHash, updatedAt: new Date() })
		.where(eq(clientUser.id, user.id))
		.returning();

	if (!record) {
		return { success: false, message: "该邮箱未注册" };
	}

	await clearClientUserCache(user.id);

	logger.info({ userId: user.id }, "客户端用户密码已重置");
	return { success: true, message: "密码重置成功" };
}
