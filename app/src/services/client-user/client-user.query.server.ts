/**
 * 客户端用户读路径：列表分页筛选、单条详情、简要资料与审批所需的批量取数
 *
 * 只读不写；所有对外取数经 `clientUserSafeCols` 投影，不外泄密码哈希与软删标记。
 */
import { and, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { db } from "#/db/index";
import { clientRole, clientUser } from "#/db/schema";
import {
	buildSortClause,
	executePaginatedQuery,
	matchAnyJsonbArrayValue,
	notDeleted,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import {
	buildMembershipCondition,
	EMPTY_DEPT_FIELDS,
	getDeptFieldsMap,
} from "./client-user.membership.server";
import type {
	ClientUserBrief,
	ClientUserDeptFields,
	ClientUserListItem,
	ClientUserListParams,
	ClientUserRecord,
} from "./client-user.types.server";

export const clientUserSafeCols = {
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
