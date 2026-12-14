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
	ne,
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
	matchAnyJsonbArrayValue,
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

/**
 * 用户归属变更钩子：表单数据范围按键「用户」解析且缓存不含角色/部门，
 * 故归属或会员关系变化后需通知宿主失效。本模块不反向依赖表单引擎。
 */
export interface ClientUserHooks {
	/** 角色分配、部门归属或账号删除后：缓存的数据范围条件失效 */
	onUserAccessChanged?: () => void;
}

let hooks: ClientUserHooks = {};

/** 注入宿主能力（幂等覆盖，不累积） */
export function setClientUserHooks(next: ClientUserHooks): void {
	hooks = next;
}

const clientUserSafeCols = {
	id: clientUser.id,
	username: clientUser.username,
	email: clientUser.email,
	avatar: clientUser.avatar,
	clientRoleIds: clientUser.clientRoleIds,
	status: clientUser.status,
	emailVerified: clientUser.emailVerified,
	/** 直属上级（人员汇报线）：表单人员类函数与审批人解析需要 */
	leaderUserId: clientUser.leaderUserId,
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

/** 无部门归属时的空展示字段 */
const EMPTY_DEPT_FIELDS: ClientUserDeptFields = {
	deptIds: [],
	primaryDeptId: null,
	deptNames: [],
	primaryDeptName: null,
	orgName: null,
};

/**
 * 列表查询条件：关键词 + 组织 / 部门归属筛选 + 页头筛选（状态 / 邮箱验证 / 角色）
 *
 * 角色以 jsonb 数组存在 `client_user.client_role_ids` 上（无关联表），多选按「命中任一角色」语义
 * （判据见 `matchAnyJsonbArrayValue`）。
 */
async function buildUserListCondition(params: ClientUserListParams) {
	const {
		keyword,
		orgId,
		deptId,
		includeSubDepts,
		status,
		emailVerified,
		roleIds,
	} = params;
	return and(
		notDeleted(clientUser.deletedAt),
		keyword
			? or(
					ilike(clientUser.username, `%${keyword}%`),
					ilike(clientUser.email, `%${keyword}%`),
				)
			: undefined,
		status ? eq(clientUser.status, status) : undefined,
		// false 是有效取值，须与「未筛选」区分，故不用真值判断
		emailVerified === undefined
			? undefined
			: eq(clientUser.emailVerified, emailVerified),
		matchAnyJsonbArrayValue(clientUser.clientRoleIds, roleIds),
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

/**
 * 获取客户端用户列表（分页 / 筛选 / 排序）
 *
 * 经 `clientUserSafeCols` 投影取数，不返回 `passwordHash` 与 `deletedAt`。
 */
/**
 * 获取客户端用户列表（分页 / 筛选 / 排序）
 *
 * 经 `clientUserSafeCols` 投影取数，不返回 `passwordHash` 与 `deletedAt`。
 */
export async function getClientUserList(params?: ClientUserListParams) {
	const { page = 1, pageSize = 20, sortField, sortOrder } = params ?? {};
	const whereCondition = await buildUserListCondition(params ?? {});
	const offset = paginationOffset(page, pageSize);

	// 排序白名单：与列 dataIndex 一一对应（组织 / 部门由关联表推导，需 join 排序故不支持）
	const sortFieldMap = {
		createdAt: clientUser.createdAt,
		updatedAt: clientUser.updatedAt,
		username: clientUser.username,
		email: clientUser.email,
		status: clientUser.status,
		lastLoginAt: clientUser.lastLoginAt,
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

/**
 * 批量把用户加入某部门
 *
 * 已有归属的用户必须与该部门同组织（否则「用户所属组织」失去唯一含义），
 * 冲突时逐个列出用户名拒绝；无主部门的用户以本次部门作为主部门。
 */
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

/** 批量取直属上级 id（审批「发起人上级」规则用；已注销上级的引用由调用方容错） */
export async function getClientUserLeaderIds(
	ids: string[],
): Promise<Record<string, string | null>> {
	if (ids.length === 0) return {};
	const rows = await db
		.select({ id: clientUser.id, leaderUserId: clientUser.leaderUserId })
		.from(clientUser)
		.where(inArray(clientUser.id, ids));
	const result: Record<string, string | null> = {};
	for (const row of rows) result[row.id] = row.leaderUserId ?? null;
	return result;
}

/**
 * 按角色取用户 id 集合
 *
 * 角色以 jsonb 数组存在 client_user.client_role_ids 上（无关联表），
 * 因此用包含判据查询；仅在用（未禁用、未注销）用户参与审批人解析。
 */
export async function listClientUsersByRoleIds(
	roleIds: string[],
): Promise<string[]> {
	if (roleIds.length === 0) return [];
	const rows = await db
		.select({ id: clientUser.id })
		.from(clientUser)
		.where(
			and(
				notDeleted(clientUser.deletedAt),
				eq(clientUser.status, "active"),
				matchAnyJsonbArrayValue(clientUser.clientRoleIds, roleIds),
			),
		);
	return rows.map((row) => row.id);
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
