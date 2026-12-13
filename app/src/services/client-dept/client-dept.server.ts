/**
 * 客户端部门管理：组织内部门树的 CRUD、移动（换父 + 同级排序）与成员归属统计
 */
import { and, count, countDistinct, eq, inArray, isNull } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db/index";
import { clientDept, clientUser, clientUserDept } from "#/db/schema";
import {
	assertClientOrgExists,
	getAllClientOrgs,
} from "#/services/client-org/client-org.server";
import { clearNamespace } from "#/shared-services/cache";
import { logger } from "#/shared-services/logger";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import {
	type CachedClientDept,
	CLIENT_DEPT_ALL_KEY,
	CLIENT_DEPT_CACHE_TTL,
	clientDeptCache,
} from "./client-dept.cache";
import type {
	clientDeptCreateSchema,
	clientDeptMoveSchema,
	clientDeptUpdateSchema,
} from "./client-dept.schemas";
import {
	buildDeptPath,
	buildDeptTree,
	collectSubtreeIds,
	type DeptTreeNode,
	formatDeptFullPath,
	isPathWithin,
} from "./client-dept.tree";

/** 部门记录（服务层对外形态，不含 deletedAt；时间列为 Date） */
export type ClientDeptRecord = Omit<
	CachedClientDept,
	"createdAt" | "updatedAt"
> & {
	createdAt: Date;
	updatedAt: Date;
};

/** 新建部门入参（schema 单一来源） */
export type CreateClientDeptInput = z.infer<typeof clientDeptCreateSchema>;

/** 更新部门入参（不含 id，id 由服务层独立参数传递） */
export type UpdateClientDeptInput = Omit<
	z.infer<typeof clientDeptUpdateSchema>,
	"id"
>;

/** 移动部门入参 */
export type MoveClientDeptInput = z.infer<typeof clientDeptMoveSchema>;

/** 树节点类型：组织节点为分组容器，部门节点才是可归属实体 */
export type OrgTreeNodeKind = "org" | "dept";

/** 左栏树与部门选择器共用的合并树节点 */
export interface ClientOrgTreeNode {
	/** 节点唯一键（组织与部门 id 不重叠，直接取各自 id） */
	key: string;
	kind: OrgTreeNodeKind;
	id: string;
	/** 部门所属组织；组织节点即自身 id */
	orgId: string;
	name: string;
	code: string;
	parentId: string | null;
	/** 物化路径；组织节点无路径 */
	path: string | null;
	sortOrder: number;
	/** 成员数：组织为组织内去重人数，部门为直属人数 */
	memberCount: number;
	/** 全路径名称（上级 / 下级）；组织节点即自身名称，供界面标识当前节点位置 */
	pathNames: string;
	/** 部门负责人 id 与用户名（组织节点恒为 null） */
	leaderUserId: string | null;
	leaderName: string | null;
	/** 说明：供编辑表单回填 */
	description: string | null;
	children: ClientOrgTreeNode[];
}

/** path 列长度上限（varchar(500)），超限即层级过深 */
const MAX_PATH_LENGTH = 500;

/**
 * 部门变更钩子：表单数据权限依赖部门树与归属，由宿主（bootstrap）注入，
 * 本模块不反向依赖表单引擎——删除/换父/新增后需要的外部失效与引用清理都在这里外抛。
 */
export interface ClientDeptHooks {
	/** 部门树变化（新增 / 换父）后：数据权限的可用部门集合失效 */
	onDeptTreeChanged?: () => void;
	/** 部门删除后：清理外部配置中的部门引用，返回清理计数供审计日志使用 */
	onDeptRemoved?: (
		deptId: string,
	) => Promise<{ roleRules: number; overrides: number } | undefined>;
}

let hooks: ClientDeptHooks = {};

/** 注入宿主能力（幂等覆盖，不累积） */
export function setClientDeptHooks(next: ClientDeptHooks): void {
	hooks = next;
}

const clientDeptSafeCols = {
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

/** 路径超长即拒绝，避免写库时才报 varchar 溢出 */
function assertPathFitsInColumn(path: string): void {
	if (path.length > MAX_PATH_LENGTH)
		throw new Error("部门层级过深，超出可支持的最大层级");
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

/** 编码在组织内必须唯一（未删部门间） */
async function assertDeptCodeAvailable(
	orgId: string,
	code: string,
	excludeId?: string,
) {
	const rows = await getClientDeptRows();
	const conflict = rows.find(
		(row) => row.orgId === orgId && row.code === code && row.id !== excludeId,
	);
	if (conflict) throw new Error(`部门编码「${code}」在该组织内已存在`);
}

/**
 * 同级名称不重名
 * 根级 parent_id 为 NULL，普通唯一索引约束不到 NULL，故由服务层把关
 */
async function assertSiblingNameAvailable(
	orgId: string,
	parentId: string | null,
	name: string,
	excludeId?: string,
) {
	const rows = await getClientDeptRows();
	const conflict = rows.find(
		(row) =>
			row.orgId === orgId &&
			row.parentId === parentId &&
			row.name === name &&
			row.id !== excludeId,
	);
	if (conflict) throw new Error("同级下已存在同名部门");
}

export async function createClientDept(
	input: CreateClientDeptInput,
): Promise<ClientDeptRecord> {
	const org = await assertClientOrgExists(input.orgId);
	await assertDeptCodeAvailable(org.id, input.code);
	await assertSiblingNameAvailable(org.id, input.parentId ?? null, input.name);
	await assertLeaderExists(input.leaderUserId);

	let parentPath: string | null = null;
	if (input.parentId) {
		const parent = await assertClientDeptExists(input.parentId);
		if (parent.orgId !== org.id) throw new Error("上级部门必须与所属组织一致");
		parentPath = parent.path;
	}

	// path 含自身 id，故 id 在服务层生成后再拼路径，避免「先插入再回写」
	const id = crypto.randomUUID();
	const path = buildDeptPath(parentPath, id);
	assertPathFitsInColumn(path);

	const [record] = await db
		.insert(clientDept)
		.values({
			id,
			orgId: org.id,
			code: input.code,
			name: input.name,
			parentId: input.parentId ?? null,
			path,
			sortOrder: input.sortOrder ?? 0,
			leaderUserId: input.leaderUserId ?? null,
			description: input.description ?? null,
		})
		.returning(clientDeptSafeCols);
	await clearClientDeptCache();
	// 新部门会改变其上级部门用户的 dept_and_children 子树集合
	hooks.onDeptTreeChanged?.();
	return record;
}

export async function updateClientDept(
	id: string,
	input: UpdateClientDeptInput,
): Promise<ClientDeptRecord> {
	const existing = await assertClientDeptExists(id);

	if (input.code !== undefined)
		await assertDeptCodeAvailable(existing.orgId, input.code, id);
	if (input.name !== undefined)
		await assertSiblingNameAvailable(
			existing.orgId,
			existing.parentId,
			input.name,
			id,
		);
	if (input.leaderUserId !== undefined)
		await assertLeaderExists(input.leaderUserId);

	const [record] = await db
		.update(clientDept)
		.set({
			...(input.code !== undefined && { code: input.code }),
			...(input.name !== undefined && { name: input.name }),
			...(input.leaderUserId !== undefined && {
				leaderUserId: input.leaderUserId,
			}),
			...(input.description !== undefined && {
				description: input.description,
			}),
			...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
			updatedAt: new Date(),
		})
		.where(and(eq(clientDept.id, id), isNull(clientDept.deletedAt)))
		.returning(clientDeptSafeCols);
	await clearClientDeptCache();
	return record;
}

/**
 * 移动部门：换父 + 重排目标父下的同级顺序
 *
 * 一次下发避免「先移动再排序」两次调用之间出现中间态；
 * 自身与全部后代的物化路径在同一事务内重算。
 */
/** 移动计划：校验通过后的目标父、新路径与后代路径重写表 */
interface DeptMovePlan {
	targetId: string;
	parentId: string | null;
	newPath: string;
	/** 后代 id → 重写后的路径 */
	rewrittenPaths: Map<string, string>;
}

/**
 * 校验移动落点并算出新路径（纯计算，不落库）
 *
 * 拒绝跨组织、移入自身或自身后代，以及「同级顺序含非目标父下的部门」。
 */
function planDeptMove(
	rows: ClientDeptRecord[],
	input: MoveClientDeptInput,
): DeptMovePlan {
	const target = rows.find((row) => row.id === input.id);
	if (!target) throw new Error("部门不存在或已删除");

	let parentPath: string | null = null;
	if (input.parentId) {
		const parent = rows.find((row) => row.id === input.parentId);
		if (!parent) throw new Error("上级部门不存在或已删除");
		if (parent.orgId !== target.orgId) throw new Error("部门不支持跨组织移动");
		if (isPathWithin(target.path, parent.path))
			throw new Error("不能将部门移入自身或其下级部门");
		parentPath = parent.path;
	}

	if (!input.siblingOrderIds.includes(target.id))
		throw new Error("同级顺序数据必须包含被移动的部门");

	for (const siblingId of input.siblingOrderIds) {
		if (siblingId === target.id) continue;
		const sibling = rows.find((row) => row.id === siblingId);
		if (!sibling) throw new Error("同级顺序中存在无效或已删除的部门");
		if (sibling.orgId !== target.orgId || sibling.parentId !== input.parentId)
			throw new Error("同级顺序数据与目标上级不一致");
	}

	const newPath = buildDeptPath(parentPath, target.id);
	const descendants = rows.filter(
		(row) => row.id !== target.id && isPathWithin(target.path, row.path),
	);
	const rewrittenPaths = new Map(
		descendants.map((row) => [
			row.id,
			`${newPath}${row.path.slice(target.path.length)}`,
		]),
	);
	for (const path of [newPath, ...rewrittenPaths.values()])
		assertPathFitsInColumn(path);

	return {
		targetId: target.id,
		parentId: input.parentId,
		newPath,
		rewrittenPaths,
	};
}

export async function moveClientDept(
	input: MoveClientDeptInput,
): Promise<void> {
	const plan = planDeptMove(await getClientDeptRows(), input);

	await db.transaction(async (tx) => {
		await tx
			.update(clientDept)
			.set({
				parentId: plan.parentId,
				path: plan.newPath,
				updatedAt: new Date(),
			})
			.where(eq(clientDept.id, plan.targetId));

		for (const [id, path] of plan.rewrittenPaths) {
			await tx
				.update(clientDept)
				.set({ path, updatedAt: new Date() })
				.where(eq(clientDept.id, id));
		}

		for (const [index, id] of input.siblingOrderIds.entries()) {
			await tx
				.update(clientDept)
				.set({ sortOrder: index, updatedAt: new Date() })
				.where(eq(clientDept.id, id));
		}
	});
	await clearClientDeptCache();
	// 换父会改变部门子树，dept_and_children 范围的可用集合随之变化
	hooks.onDeptTreeChanged?.();
}

/** 部门负责人须是存在的未删客户端用户（外键之外的语义校验，避免写库时抛裸外键错误） */
async function assertLeaderExists(
	leaderUserId: string | null | undefined,
): Promise<void> {
	if (!leaderUserId) return;
	const [user] = await db
		.select({ id: clientUser.id })
		.from(clientUser)
		.where(and(eq(clientUser.id, leaderUserId), isNull(clientUser.deletedAt)))
		.limit(1);
	if (!user) throw new Error("负责人不存在或已删除");
}

/**
 * 删除部门（软删除）
 *
 * 有子部门或仍有成员归属时拒绝：子部门靠 parent_id 悬挂、成员靠关联表悬挂，
 * 两者都会让数据不可解释，故一律要求管理员先显式处理。
 * 注销用户会一并清理其归属行（见 deleteClientUser），故此处统计全部关联行即可。
 *
 * 删除后清理数据权限里指向本部门的引用：软删部门的重建会得到新 id，
 * 不清则旧配置永久残留且静默失效。
 */
export async function deleteClientDept(id: string): Promise<boolean> {
	const rows = await getClientDeptRows();
	const target = rows.find((row) => row.id === id);
	if (!target) return false;

	if (rows.some((row) => row.parentId === id))
		throw new Error("该部门下仍有子部门，请先删除或迁移子部门");

	const memberCount = await db.$count(
		db.select().from(clientUserDept).where(eq(clientUserDept.deptId, id)),
	);
	if (memberCount > 0)
		throw new Error(`该部门下仍有 ${memberCount} 位成员，请先移出成员`);

	// 先清引用再软删：清理失败时部门仍在（状态一致），且引用只可能被收窄
	const cleaned = await hooks.onDeptRemoved?.(id);
	await db
		.update(clientDept)
		.set({ deletedAt: new Date() })
		.where(eq(clientDept.id, id));
	await clearClientDeptCache();

	if (cleaned && (cleaned.roleRules > 0 || cleaned.overrides > 0)) {
		logger.info(
			{
				deptId: id,
				roleRules: cleaned.roleRules,
				overrides: cleaned.overrides,
			},
			"删除部门：已清理数据权限中的部门引用",
		);
	}
	return true;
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
