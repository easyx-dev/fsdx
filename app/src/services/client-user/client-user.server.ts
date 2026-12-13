/**
 * 客户端用户（client_user）管理：CRUD 操作
 */
import bcrypt from "bcryptjs";
import {
	and,
	asc,
	eq,
	ilike,
	inArray,
	isNull,
	notInArray,
	or,
	type SQL,
	sql,
} from "drizzle-orm";
import type { z } from "zod";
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
	type ClientDeptRecord,
	clearClientDeptCache,
	getClientDeptBriefs,
	getClientDeptSubtreeIds,
	resolveDeptOrg,
} from "#/services/client-dept/client-dept.server";
import { getClientOrgBriefs } from "#/services/client-org/client-org.server";
import { logger } from "#/shared-services/logger";
import {
	buildSortClause,
	executePaginatedQuery,
	notDeleted,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import type {
	clientUserCreateSchema,
	clientUserListSchema,
	clientUserUpdateSchema,
} from "./client-user.schemas";

export type ClientUserRecord = Omit<
	typeof clientUser.$inferSelect,
	"passwordHash" | "deletedAt"
>;

/** 用户部门归属：部门集合 + 主部门 + 展示用名称（组织名由主部门推导） */
export interface ClientUserDeptFields {
	deptIds: string[];
	primaryDeptId: string | null;
	deptNames: string[];
	primaryDeptName: string | null;
	orgName: string | null;
}

/** 客户端用户列表项（含角色名称与部门归属） */
export interface ClientUserListItem
	extends ClientUserRecord,
		ClientUserDeptFields {
	roleNames: string[];
}

/** 新建客户端用户入参（schema 单一来源） */
export type CreateClientUserInput = z.infer<typeof clientUserCreateSchema>;

/** 更新客户端用户入参（不含 id，id 由服务层独立参数传递） */
export type UpdateClientUserInput = Omit<
	z.infer<typeof clientUserUpdateSchema>,
	"id"
>;

/** 客户端用户列表查询参数 */
export type ClientUserListParams = z.infer<typeof clientUserListSchema>;

const clientUserSafeCols = {
	id: clientUser.id,
	username: clientUser.username,
	email: clientUser.email,
	avatar: clientUser.avatar,
	clientRoleIds: clientUser.clientRoleIds,
	status: clientUser.status,
	emailVerified: clientUser.emailVerified,
	lastLoginAt: clientUser.lastLoginAt,
	createdAt: clientUser.createdAt,
	updatedAt: clientUser.updatedAt,
};

/** 批量查询客户端角色 id 到名称的映射 */
async function getRoleNameMap(roleIds: string[]): Promise<Map<string, string>> {
	const roles = await db
		.select()
		.from(clientRole)
		.where(and(inArray(clientRole.id, roleIds), isNull(clientRole.deletedAt)));
	return new Map(roles.map((r) => [r.id, r.name]));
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

/** 单个用户的部门归属（不含展示名称） */
interface MembershipEntry {
	deptIds: string[];
	primaryDeptId: string | null;
}

/** 事务执行器：调用方在事务内传入 tx，无需事务时传入 db */
type DbExecutor = Pick<typeof db, "delete" | "insert" | "select" | "update">;

/**
 * 批量读取用户的部门归属
 * 按加入时间升序；同一事务批量插入的行 created_at 相同，再以 id 兜底保证顺序稳定
 */
async function getMembershipMap(
	userIds: string[],
): Promise<Map<string, MembershipEntry>> {
	const result = new Map<string, MembershipEntry>();
	if (userIds.length === 0) return result;

	const rows = await db
		.select({
			userId: clientUserDept.userId,
			deptId: clientUserDept.deptId,
			isPrimary: clientUserDept.isPrimary,
		})
		.from(clientUserDept)
		.where(inArray(clientUserDept.userId, userIds))
		.orderBy(asc(clientUserDept.createdAt), asc(clientUserDept.id));

	for (const row of rows) {
		const entry = result.get(row.userId) ?? {
			deptIds: [],
			primaryDeptId: null,
		};
		entry.deptIds.push(row.deptId);
		if (row.isPrimary) entry.primaryDeptId = row.deptId;
		result.set(row.userId, entry);
	}
	return result;
}

/**
 * 解析并校验部门归属：去重 + 主部门校验
 *
 * 部门可为空集（本期不强制「用户必须有部门」）；非空时主部门缺省取第一个，
 * 跨组织集合由 `resolveDeptOrg` 拒绝——归属跨组织会让「用户所属组织」失去唯一含义。
 */
async function resolveMembership(
	deptIds: string[],
	primaryDeptId: string | null | undefined,
): Promise<MembershipEntry> {
	const uniqueDeptIds = [...new Set(deptIds)];
	await resolveDeptOrg(uniqueDeptIds);

	if (uniqueDeptIds.length === 0) {
		if (primaryDeptId) throw new Error("主部门必须是该用户所属部门之一");
		return { deptIds: [], primaryDeptId: null };
	}

	const primary = primaryDeptId ?? uniqueDeptIds[0];
	if (!primary || !uniqueDeptIds.includes(primary))
		throw new Error("主部门必须是该用户所属部门之一");
	return { deptIds: uniqueDeptIds, primaryDeptId: primary };
}

/**
 * 更新场景的归属解析：未显式给主部门时优先保留原主部门
 *
 * 编辑其他字段时表单总会带上部门集合，若一律取第一个会把主部门悄悄改掉，
 * 故此处先读当前主部门——它仍在集合内就保留，否则才回落到第一个。
 */
async function resolveMembershipForUpdate(
	userId: string,
	deptIds: string[],
	primaryDeptId: string | null | undefined,
): Promise<MembershipEntry> {
	const uniqueDeptIds = [...new Set(deptIds)];
	await resolveDeptOrg(uniqueDeptIds);

	if (uniqueDeptIds.length === 0) {
		if (primaryDeptId) throw new Error("主部门必须是该用户所属部门之一");
		return { deptIds: [], primaryDeptId: null };
	}

	if (primaryDeptId) {
		if (!uniqueDeptIds.includes(primaryDeptId))
			throw new Error("主部门必须是该用户所属部门之一");
		return { deptIds: uniqueDeptIds, primaryDeptId };
	}

	const [current] = await db
		.select({ deptId: clientUserDept.deptId })
		.from(clientUserDept)
		.where(
			and(
				eq(clientUserDept.userId, userId),
				eq(clientUserDept.isPrimary, true),
			),
		)
		.limit(1);
	const retained =
		current && uniqueDeptIds.includes(current.deptId)
			? current.deptId
			: uniqueDeptIds[0];
	return { deptIds: uniqueDeptIds, primaryDeptId: retained ?? null };
}

/**
 * 写入用户部门归属（差异更新：移除多余、补齐缺失、重置主部门标记）
 *
 * 主部门标记先整体清空再置一，避免同一用户出现两条 is_primary 触发部分唯一索引冲突。
 */
async function syncUserDeptMemberships(
	executor: DbExecutor,
	userId: string,
	membership: MembershipEntry,
): Promise<void> {
	await executor
		.delete(clientUserDept)
		.where(
			and(
				eq(clientUserDept.userId, userId),
				membership.deptIds.length > 0
					? notInArray(clientUserDept.deptId, membership.deptIds)
					: undefined,
			),
		);

	const existing = await executor
		.select({ deptId: clientUserDept.deptId })
		.from(clientUserDept)
		.where(eq(clientUserDept.userId, userId));
	const existingIds = new Set(existing.map((row) => row.deptId));
	const toInsert = membership.deptIds.filter((id) => !existingIds.has(id));
	if (toInsert.length > 0) {
		await executor
			.insert(clientUserDept)
			.values(toInsert.map((deptId) => ({ userId, deptId })))
			.onConflictDoNothing();
	}

	await executor
		.update(clientUserDept)
		.set({ isPrimary: false, updatedAt: new Date() })
		.where(eq(clientUserDept.userId, userId));
	if (membership.primaryDeptId) {
		await executor
			.update(clientUserDept)
			.set({ isPrimary: true, updatedAt: new Date() })
			.where(
				and(
					eq(clientUserDept.userId, userId),
					eq(clientUserDept.deptId, membership.primaryDeptId),
				),
			);
	}
}

/**
 * 组织 / 部门筛选条件：经关联表子查询命中（任一部门命中语义）
 *
 * 按组织筛选中该组织下任一部门的成员；按部门筛选在 `includeSubDepts` 时先展开子树 id。
 */
async function buildMembershipCondition(params: {
	orgId?: string;
	deptId?: string;
	includeSubDepts?: boolean;
}): Promise<SQL | undefined> {
	const conditions: SQL[] = [];

	if (params.orgId) {
		conditions.push(
			inArray(
				clientUser.id,
				db
					.select({ userId: clientUserDept.userId })
					.from(clientUserDept)
					.innerJoin(clientDept, eq(clientDept.id, clientUserDept.deptId))
					.where(eq(clientDept.orgId, params.orgId)),
			),
		);
	}

	if (params.deptId) {
		const deptIds = params.includeSubDepts
			? await getClientDeptSubtreeIds(params.deptId)
			: [params.deptId];
		conditions.push(
			deptIds.length > 0
				? inArray(
						clientUser.id,
						db
							.select({ userId: clientUserDept.userId })
							.from(clientUserDept)
							.where(inArray(clientUserDept.deptId, deptIds)),
					)
				: sql`false`,
		);
	}

	return conditions.length > 0 ? and(...conditions) : undefined;
}

/** 批量解析用户的部门展示字段（部门名 / 主部门名 / 组织名） */
async function getDeptFieldsMap(
	userIds: string[],
): Promise<Map<string, ClientUserDeptFields>> {
	const result = new Map<string, ClientUserDeptFields>();
	const membershipMap = await getMembershipMap(userIds);
	if (membershipMap.size === 0) return result;

	const deptIds = [
		...new Set([...membershipMap.values()].flatMap((entry) => entry.deptIds)),
	];
	const deptBriefs = await getClientDeptBriefs(deptIds);
	const deptNameMap = new Map(deptBriefs.map((dept) => [dept.id, dept.name]));
	const deptOrgMap = new Map(deptBriefs.map((dept) => [dept.id, dept.orgId]));

	const orgIds = [...new Set(deptBriefs.map((dept) => dept.orgId))];
	const orgBriefs = await getClientOrgBriefs(orgIds);
	const orgNameMap = new Map(orgBriefs.map((org) => [org.id, org.name]));

	for (const userId of userIds) {
		const entry = membershipMap.get(userId) ?? EMPTY_DEPT_FIELDS;
		const primaryOrgId = entry.primaryDeptId
			? deptOrgMap.get(entry.primaryDeptId)
			: undefined;
		result.set(userId, {
			deptIds: entry.deptIds,
			primaryDeptId: entry.primaryDeptId,
			deptNames: entry.deptIds
				.map((id) => deptNameMap.get(id))
				.filter((name): name is string => !!name),
			primaryDeptName: entry.primaryDeptId
				? (deptNameMap.get(entry.primaryDeptId) ?? null)
				: null,
			orgName: primaryOrgId ? (orgNameMap.get(primaryOrgId) ?? null) : null,
		});
	}
	return result;
}

/** 获取客户端用户列表（支持关键词搜索和排序，排除 password_hash 敏感字段） */
/** 无部门归属时的空展示字段 */
const EMPTY_DEPT_FIELDS: ClientUserDeptFields = {
	deptIds: [],
	primaryDeptId: null,
	deptNames: [],
	primaryDeptName: null,
	orgName: null,
};

/** 列表查询条件：关键词 + 组织 / 部门归属筛选 */
async function buildUserListCondition(params: ClientUserListParams) {
	const { keyword, orgId, deptId, includeSubDepts } = params;
	return and(
		notDeleted(clientUser.deletedAt),
		keyword
			? or(
					ilike(clientUser.username, `%${keyword}%`),
					ilike(clientUser.email, `%${keyword}%`),
				)
			: undefined,
		await buildMembershipCondition({ orgId, deptId, includeSubDepts }),
	);
}

/** 组装列表项：角色名与部门归属均为批量解析的结果 */
function toListItem(
	record: ClientUserRecord & { clientRoleIds: string[] },
	roleNameMap: Map<string, string>,
	deptFieldsMap: Map<string, ClientUserDeptFields>,
): ClientUserListItem {
	return {
		...record,
		roleNames: record.clientRoleIds
			.map((id) => roleNameMap.get(id))
			.filter((name): name is string => !!name),
		...(deptFieldsMap.get(record.id) ?? EMPTY_DEPT_FIELDS),
	};
}

export async function getClientUserList(params?: ClientUserListParams) {
	const { page = 1, pageSize = 20, sortField, sortOrder } = params ?? {};
	const whereCondition = await buildUserListCondition(params ?? {});
	const offset = paginationOffset(page, pageSize);

	const sortFieldMap = {
		createdAt: clientUser.createdAt,
		updatedAt: clientUser.updatedAt,
		username: clientUser.username,
		email: clientUser.email,
	};
	const direction = buildSortClause(
		sortFieldMap,
		sortField,
		sortOrder,
		"createdAt",
	);

	const result = await executePaginatedQuery(
		db
			.select(clientUserSafeCols)
			.from(clientUser)
			.where(whereCondition)
			.orderBy(direction)
			.limit(pageSize)
			.offset(offset),
		db.$count(db.select().from(clientUser).where(whereCondition)),
		page,
		pageSize,
	);

	const roleIds = [...new Set(result.records.flatMap((r) => r.clientRoleIds))];
	const roleNameMap = await getRoleNameMap(roleIds);
	const deptFieldsMap = await getDeptFieldsMap(result.records.map((r) => r.id));

	return {
		...result,
		records: result.records.map((record) =>
			toListItem(record, roleNameMap, deptFieldsMap),
		),
	};
}

/** 获取单个客户端用户（对外形态，不含内部字段） */
export async function getClientUser(id: string) {
	const [record] = await db
		.select(clientUserSafeCols)
		.from(clientUser)
		.where(and(eq(clientUser.id, id), notDeleted(clientUser.deletedAt)))
		.limit(1);
	return record;
}

/**
 * 客户端用户简要资料：供「只存 userId 的只读数据」（埋点事件、审计记录等）展示可读标识
 *
 * 与列表项的区别：不带角色、不含角色计算，一次批量取回多行，供表格一页共用。
 */
export interface ClientUserBrief {
	id: string;
	/** 用户名：唯一且人类可读，作为展示主标识 */
	username: string;
	/** 邮箱：无联系方式查看权限时为 null（不返回半遮掉的残值） */
	email: string | null;
	status: string;
	/** 是否已软删除：已注销用户仍需显示用户名，不能当作解析失败 */
	isDeleted: boolean;
	createdAt: Date;
	lastLoginAt: Date | null;
}

/**
 * 批量解析客户端用户资料（key = id）
 *
 * 不按 `deleted_at` 过滤：埋点与审计里引用的用户可能已注销，此时仍应显示其用户名，
 * 否则历史数据会退化成裸 uuid。无权限时由调用方（SFn 层）决定是否调用，此处不判权限。
 */
export async function getClientUserBriefs(
	ids: string[],
	options: { revealContact?: boolean } = {},
): Promise<Record<string, ClientUserBrief>> {
	if (ids.length === 0) return {};

	const rows = await db
		.select({
			id: clientUser.id,
			username: clientUser.username,
			email: clientUser.email,
			status: clientUser.status,
			deletedAt: clientUser.deletedAt,
			createdAt: clientUser.createdAt,
			lastLoginAt: clientUser.lastLoginAt,
		})
		.from(clientUser)
		.where(inArray(clientUser.id, ids));

	const revealContact = options.revealContact ?? false;
	const briefs: Record<string, ClientUserBrief> = {};
	for (const row of rows) {
		briefs[row.id] = {
			id: row.id,
			username: row.username,
			email: revealContact ? row.email : null,
			status: row.status,
			isDeleted: Boolean(row.deletedAt),
			createdAt: row.createdAt,
			lastLoginAt: row.lastLoginAt,
		};
	}
	return briefs;
}

export async function createClientUser(input: CreateClientUserInput) {
	const roleIds = input.clientRoleIds ?? [];
	await assertClientRolesExist(roleIds);
	const membership = await resolveMembership(
		input.deptIds ?? [],
		input.primaryDeptId,
	);
	const passwordHash = await bcrypt.hash(input.password, 12);

	// 用户与部门归属同事务落库：归属失败不应留下「半配置」的账号
	return db.transaction(async (tx) => {
		const [record] = await tx
			.insert(clientUser)
			.values({
				username: input.username,
				email: input.email,
				passwordHash,
				status: "active",
				clientRoleIds: roleIds,
			})
			.returning(clientUserSafeCols);
		if (record && membership.deptIds.length > 0) {
			await syncUserDeptMemberships(tx, record.id, membership);
		}
		return record;
	});
}

export async function updateClientUser(
	id: string,
	input: UpdateClientUserInput,
) {
	if (input.clientRoleIds !== undefined) {
		await assertClientRolesExist(input.clientRoleIds);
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

	const record = await db.transaction(async (tx) => {
		const [row] = await tx
			.update(clientUser)
			.set(setData)
			.where(and(eq(clientUser.id, id), notDeleted(clientUser.deletedAt)))
			.returning(clientUserSafeCols);
		if (row && membership) await syncUserDeptMemberships(tx, id, membership);
		return row;
	});

	if (record) {
		// 状态或角色分配变更时清除缓存，避免返回已禁用用户或过期角色列表
		if (input.status !== undefined || input.clientRoleIds !== undefined) {
			await clearClientUserCache(id);
		}
		if (input.deptIds === undefined && input.primaryDeptId) {
			await setUserPrimaryDept(id, input.primaryDeptId);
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
/**
 * 校验待加入用户可用且与目标部门同组织
 * 返回去重后的用户 id；跨组织的用户会被逐个点名拒绝
 */
async function assertAssignableToDept(
	dept: ClientDeptRecord,
	userIds: string[],
): Promise<string[]> {
	const uniqueUserIds = [...new Set(userIds)];

	const users = await db
		.select({ id: clientUser.id, username: clientUser.username })
		.from(clientUser)
		.where(
			and(
				inArray(clientUser.id, uniqueUserIds),
				notDeleted(clientUser.deletedAt),
			),
		);
	if (users.length !== uniqueUserIds.length)
		throw new Error("存在无效或已删除的用户");

	const memberships = await db
		.select({ userId: clientUserDept.userId, orgId: clientDept.orgId })
		.from(clientUserDept)
		.innerJoin(clientDept, eq(clientDept.id, clientUserDept.deptId))
		.where(inArray(clientUserDept.userId, uniqueUserIds));
	const conflictIds = new Set(
		memberships
			.filter((row) => row.orgId !== dept.orgId)
			.map((row) => row.userId),
	);
	if (conflictIds.size > 0) {
		const names = users
			.filter((user) => conflictIds.has(user.id))
			.map((user) => user.username);
		throw new Error(`以下用户已归属其他组织，不能加入：${names.join("、")}`);
	}
	return uniqueUserIds;
}

export async function assignUsersToDept(
	deptId: string,
	userIds: string[],
): Promise<{ added: number }> {
	const dept = await assertClientDeptExists(deptId);
	const uniqueUserIds = await assertAssignableToDept(dept, userIds);

	return db.transaction(async (tx) => {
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

	return db.transaction(async (tx) => {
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
	});
	await clearClientUserCache(id);
	await clearClientDeptCache();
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
