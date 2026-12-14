/**
 * 客户端部门写路径：新建 / 编辑 / 移动（换父 + 同级排序）/ 删除
 *
 * 物化路径与同级约束由服务层把关（NULL 父级绕得过唯一索引），
 * 每次写入后失效部门缓存并触发宿主钩子；换父在单事务内重算自身与全部后代的路径。
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { clientDept, clientUser, clientUserDept } from "#/db/schema";
import { assertClientOrgExists } from "#/services/client-org/client-org.server";
import { logger } from "#/shared-services/logger";
import {
	assertClientDeptExists,
	clearClientDeptCache,
	clientDeptSafeCols,
	getClientDeptRows,
} from "./client-dept.query.server";
import { buildDeptPath, isPathWithin } from "./client-dept.tree";
import type {
	ClientDeptHooks,
	ClientDeptRecord,
	CreateClientDeptInput,
	MoveClientDeptInput,
	UpdateClientDeptInput,
} from "./client-dept.types.server";

/** path 列长度上限（varchar(500)），超限即层级过深 */
const MAX_PATH_LENGTH = 500;

let hooks: ClientDeptHooks = {};

/** 注入宿主能力（幂等覆盖，不累积） */
export function setClientDeptHooks(next: ClientDeptHooks): void {
	hooks = next;
}

/** 路径超长即拒绝，避免写库时才报 varchar 溢出 */
function assertPathFitsInColumn(path: string): void {
	if (path.length > MAX_PATH_LENGTH)
		throw new Error("部门层级过深，超出可支持的最大层级");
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

/**
 * 移动部门：换父 + 重排目标父下的同级顺序
 *
 * 一次下发避免「先移动再排序」两次调用之间出现中间态；
 * 自身与全部后代的物化路径在同一事务内重算。
 */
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
