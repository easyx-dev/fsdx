/**
 * 客户端用户与部门的归属关系：归属读写、主部门解析、筛选条件与展示字段
 *
 * 归属跨组织即失去「用户所属组织」的唯一含义，故校验与写入都收敛在这里；
 * 读侧（列表筛选、展示字段）与写侧（新建/编辑用户、批量加入移出部门）共用本模块。
 */
import { and, asc, eq, inArray, notInArray, type SQL, sql } from "drizzle-orm";
import { db } from "#/db/index";
import { clientDept, clientUser, clientUserDept } from "#/db/schema";
import {
	type ClientDeptRecord,
	getClientDeptBriefs,
	getClientDeptSubtreeIds,
	resolveDeptOrg,
} from "#/services/client-dept/client-dept.server";
import { getClientOrgBriefs } from "#/services/client-org/client-org.server";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import type { ClientUserDeptFields } from "./client-user.types.server";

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
export async function resolveMembership(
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
export async function resolveMembershipForUpdate(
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
export async function syncUserDeptMemberships(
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
export async function buildMembershipCondition(params: {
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

/** 无部门归属时的空展示字段 */
export const EMPTY_DEPT_FIELDS: ClientUserDeptFields = {
	deptIds: [],
	primaryDeptId: null,
	deptNames: [],
	primaryDeptName: null,
	orgName: null,
};

/** 批量解析用户的部门展示字段（部门名 / 主部门名 / 组织名） */
export async function getDeptFieldsMap(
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

/**
 * 校验待加入用户可用且与目标部门同组织
 * 返回去重后的用户 id；跨组织的用户会被逐个点名拒绝
 */
export async function assertAssignableToDept(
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
