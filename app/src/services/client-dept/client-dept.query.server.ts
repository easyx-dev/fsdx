/**
 * 客户端部门读路径：全量部门行（带缓存）、存在性校验、子树与合并树、成员数聚合
 *
 * 部门数量少且树 / 选择器 / 名称解析都依赖，故按全集缓存结构与读取；
 * 成员数随用户侧变动，不入缓存，每次实时聚合。
 */
import { and, count, countDistinct, eq, inArray, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { clientDept, clientUser, clientUserDept } from "#/db/schema";
import { getAllClientOrgs } from "#/services/client-org/client-org.server";
import { clearNamespace } from "#/shared-services/cache";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import {
	type CachedClientDept,
	CLIENT_DEPT_ALL_KEY,
	CLIENT_DEPT_CACHE_TTL,
	clientDeptCache,
} from "./client-dept.cache";
import {
	buildDeptTree,
	collectSubtreeIds,
	type DeptTreeNode,
	formatDeptFullPath,
} from "./client-dept.tree";
import type {
	ClientDeptRecord,
	ClientOrgTreeNode,
} from "./client-dept.types.server";

export const clientDeptSafeCols = {
	id: clientDept.id,
	orgId: clientDept.orgId,
	code: clientDept.code,
	name: clientDept.name,
	parentId: clientDept.parentId,
	path: clientDept.path,
	sortOrder: clientDept.sortOrder,
	leaderUserId: clientDept.leaderUserId,
	description: clientDept.description,
	createdAt: clientDept.createdAt,
	updatedAt: clientDept.updatedAt,
};

/** 失效部门缓存（部门任何写操作后调用） */
export async function clearClientDeptCache(): Promise<void> {
	await clearNamespace(clientDeptCache);
}

/** 缓存读取形态 → 对外形态：时间列由 ISO 字符串还原 */
function toClientDeptRecord(row: CachedClientDept): ClientDeptRecord {
	return {
		...row,
		createdAt: new Date(row.createdAt),
		updatedAt: new Date(row.updatedAt),
	};
}

/**
 * 全部未删部门（懒加载：cache miss → 查库 → 写缓存）
 * 部门数量少且树 / 选择器 / 名称解析都依赖，故全量缓存而非按组织分页
 */
export async function getClientDeptRows(): Promise<ClientDeptRecord[]> {
	const cached = await clientDeptCache.getItem(CLIENT_DEPT_ALL_KEY);
	if (cached) return cached.map(toClientDeptRecord);

	const rows = await db
		.select(clientDeptSafeCols)
		.from(clientDept)
		.where(notDeleted(clientDept.deletedAt))
		.orderBy(clientDept.orgId, clientDept.sortOrder, clientDept.code);
	// 缓存值经 JSON 往返，时间列必须先序列化为 ISO 字符串
	const cachedRows: CachedClientDept[] = rows.map((row) => ({
		...row,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	}));
	await clientDeptCache.setItem(CLIENT_DEPT_ALL_KEY, cachedRows, {
		ttl: CLIENT_DEPT_CACHE_TTL,
	});
	return cachedRows.map(toClientDeptRecord);
}

/** 按 id 取部门摘要（供用户模块解析部门名与所属组织） */
export async function getClientDeptBriefs(
	ids: string[],
): Promise<ClientDeptRecord[]> {
	if (ids.length === 0) return [];
	const wanted = new Set(ids);
	return (await getClientDeptRows()).filter((row) => wanted.has(row.id));
}

/** 单个部门（未删）；不存在即抛错，供写入路径校验 */
export async function assertClientDeptExists(
	deptId: string,
): Promise<ClientDeptRecord> {
	const record = (await getClientDeptRows()).find((row) => row.id === deptId);
	if (!record) throw new Error("部门不存在或已删除");
	return record;
}

/**
 * 校验部门集合均存在（不要求同组织）：角色数据范围 / 表单数据权限引用部门时使用
 * 空集合视为合法——调用方按 fail-closed 自行处理「无可用部门」
 */
export async function assertClientDeptsExist(
	deptIds: readonly string[],
): Promise<void> {
	const unique = [...new Set(deptIds)];
	if (unique.length === 0) return;
	const rows = await getClientDeptBriefs(unique);
	if (rows.length !== unique.length) throw new Error("存在无效或已删除的部门");
}

/**
 * 校验部门集合均存在且属于同一组织，返回该组织 id
 * 空集合返回 null（部门归属可选，尚未归属的用户合法存在）
 */
export async function resolveDeptOrg(
	deptIds: string[],
): Promise<string | null> {
	if (deptIds.length === 0) return null;
	const uniqueIds = [...new Set(deptIds)];
	const rows = await getClientDeptBriefs(uniqueIds);
	if (rows.length !== uniqueIds.length)
		throw new Error("存在无效或已删除的部门");

	const orgIds = new Set(rows.map((row) => row.orgId));
	if (orgIds.size > 1) throw new Error("一个用户的部门必须属于同一组织");
	return rows[0]?.orgId ?? null;
}

/** 某部门及其全部后代 id（含自身） */
export async function getClientDeptSubtreeIds(
	deptId: string,
): Promise<string[]> {
	return collectSubtreeIds(await getClientDeptRows(), deptId);
}

/**
 * 成员数聚合：部门去重人数（按 dept_id 分组）与组织去重人数
 * 软删用户不计入；成员数不入缓存，用户侧任一变动都无需清部门缓存
 */
export async function countMembers(): Promise<{
	byDept: Map<string, number>;
	byOrg: Map<string, number>;
}> {
	const [deptRows, orgRows] = await Promise.all([
		db
			.select({ deptId: clientUserDept.deptId, total: count() })
			.from(clientUserDept)
			.innerJoin(clientUser, eq(clientUser.id, clientUserDept.userId))
			.where(isNull(clientUser.deletedAt))
			.groupBy(clientUserDept.deptId),
		db
			.select({
				orgId: clientDept.orgId,
				total: countDistinct(clientUserDept.userId),
			})
			.from(clientUserDept)
			.innerJoin(clientDept, eq(clientDept.id, clientUserDept.deptId))
			.innerJoin(clientUser, eq(clientUser.id, clientUserDept.userId))
			.where(and(isNull(clientDept.deletedAt), isNull(clientUser.deletedAt)))
			.groupBy(clientDept.orgId),
	]);

	return {
		byDept: new Map(deptRows.map((row) => [row.deptId, row.total])),
		byOrg: new Map(orgRows.map((row) => [row.orgId, row.total])),
	};
}

/** 部门负责人用户名映射（批量一次取回，供树节点展示与编辑回填） */
async function getLeaderNameMap(
	leaderIds: string[],
): Promise<Map<string, string>> {
	if (leaderIds.length === 0) return new Map();
	const rows = await db
		.select({ id: clientUser.id, username: clientUser.username })
		.from(clientUser)
		.where(inArray(clientUser.id, leaderIds));
	return new Map(rows.map((row) => [row.id, row.username]));
}

/** 组织 → 部门 合并树（左栏树与部门选择器共用） */
export async function getClientOrgTree(): Promise<ClientOrgTreeNode[]> {
	const [orgs, deptRows, members] = await Promise.all([
		getAllClientOrgs(),
		getClientDeptRows(),
		countMembers(),
	]);

	const rowById = new Map(deptRows.map((row) => [row.id, row]));
	const leaderNameMap = await getLeaderNameMap(
		[...new Set(deptRows.map((row) => row.leaderUserId))].filter(
			(id): id is string => !!id,
		),
	);

	return orgs.map((org) => {
		const orgDepts = deptRows.filter((row) => row.orgId === org.id);
		const deptNodes: DeptTreeNode[] = buildDeptTree(orgDepts);
		const toTreeNode = (node: DeptTreeNode): ClientOrgTreeNode => {
			const leaderUserId = rowById.get(node.id)?.leaderUserId ?? null;
			return {
				key: node.id,
				kind: "dept",
				id: node.id,
				orgId: node.orgId,
				name: node.name,
				code: node.code,
				parentId: node.parentId,
				path: node.path,
				sortOrder: node.sortOrder,
				memberCount: members.byDept.get(node.id) ?? 0,
				pathNames: formatDeptFullPath(orgDepts, node.id),
				leaderUserId,
				leaderName: leaderUserId
					? (leaderNameMap.get(leaderUserId) ?? null)
					: null,
				description: rowById.get(node.id)?.description ?? null,
				children: node.children.map(toTreeNode),
			};
		};

		return {
			key: org.id,
			kind: "org",
			id: org.id,
			orgId: org.id,
			name: org.name,
			code: org.code,
			parentId: null,
			path: null,
			sortOrder: org.sortOrder,
			memberCount: members.byOrg.get(org.id) ?? 0,
			pathNames: org.name,
			leaderUserId: null,
			leaderName: null,
			description: org.description,
			children: deptNodes.map(toTreeNode),
		};
	});
}

/** 部门负责人（id + 用户名）：审批「部门负责人」规则使用 */
export async function getClientDeptLeader(
	deptId: string,
): Promise<{ userId: string; name: string } | null> {
	const record = (await getClientDeptRows()).find((row) => row.id === deptId);
	if (!record?.leaderUserId) return null;
	const names = await getLeaderNameMap([record.leaderUserId]);
	return {
		userId: record.leaderUserId,
		name: names.get(record.leaderUserId) ?? "",
	};
}
