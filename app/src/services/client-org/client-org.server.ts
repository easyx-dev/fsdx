/**
 * 客户端组织管理：组织（扁平）的 CRUD、编码/名称唯一校验与同级排序
 */
import { and, eq, isNull, ne } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db/index";
import { clientDept, clientOrg } from "#/db/schema";
import { clearNamespace } from "#/shared-services/cache";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import {
	type CachedClientOrg,
	CLIENT_ORG_ALL_KEY,
	CLIENT_ORG_CACHE_TTL,
	clientOrgCache,
} from "./client-org.cache";
import type {
	clientOrgCreateSchema,
	clientOrgUpdateSchema,
} from "./client-org.schemas";

/** 组织记录（服务层对外形态，不含 deletedAt；时间列为 Date） */
export type ClientOrgRecord = Omit<
	CachedClientOrg,
	"createdAt" | "updatedAt"
> & {
	createdAt: Date;
	updatedAt: Date;
};

/** 新建组织入参（schema 单一来源） */
export type CreateClientOrgInput = z.infer<typeof clientOrgCreateSchema>;

/** 更新组织入参（不含 id，id 由服务层独立参数传递） */
export type UpdateClientOrgInput = Omit<
	z.infer<typeof clientOrgUpdateSchema>,
	"id"
>;

/** 组织名称/编码查重时的排除 id（更新场景排除自身） */
type ExcludeId = string | undefined;

const clientOrgSafeCols = {
	id: clientOrg.id,
	code: clientOrg.code,
	name: clientOrg.name,
	description: clientOrg.description,
	sortOrder: clientOrg.sortOrder,
	createdAt: clientOrg.createdAt,
	updatedAt: clientOrg.updatedAt,
};

/** 失效组织缓存（组织任何写操作后调用） */
export async function clearClientOrgCache(): Promise<void> {
	await clearNamespace(clientOrgCache);
}

/** 缓存读取形态 → 对外形态：时间列由 ISO 字符串还原 */
function toClientOrgRecord(row: CachedClientOrg): ClientOrgRecord {
	return {
		...row,
		createdAt: new Date(row.createdAt),
		updatedAt: new Date(row.updatedAt),
	};
}

/**
 * 全部组织（懒加载：cache miss → 查库 → 写缓存）
 * 组织数量少且列表/树/下拉都依赖，故全量缓存而非分页查询
 */
export async function getAllClientOrgs(): Promise<ClientOrgRecord[]> {
	const cached = await clientOrgCache.getItem(CLIENT_ORG_ALL_KEY);
	if (cached) return cached.map(toClientOrgRecord);

	const rows = await db
		.select(clientOrgSafeCols)
		.from(clientOrg)
		.where(notDeleted(clientOrg.deletedAt))
		.orderBy(clientOrg.sortOrder, clientOrg.name);
	// 缓存值经 JSON 往返，时间列必须先序列化为 ISO 字符串
	const cachedRows: CachedClientOrg[] = rows.map((row) => ({
		...row,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString(),
	}));
	await clientOrgCache.setItem(CLIENT_ORG_ALL_KEY, cachedRows, {
		ttl: CLIENT_ORG_CACHE_TTL,
	});
	return cachedRows.map(toClientOrgRecord);
}

/** 按 id 取组织摘要（供部门模块解析组织名，数据来自全量缓存） */
export async function getClientOrgBriefs(
	ids: string[],
): Promise<ClientOrgRecord[]> {
	if (ids.length === 0) return [];
	const wanted = new Set(ids);
	const rows = await getAllClientOrgs();
	return rows.filter((row) => wanted.has(row.id));
}

/** 取单个组织（未删） */
async function getClientOrg(id: string) {
	const [record] = await db
		.select(clientOrgSafeCols)
		.from(clientOrg)
		.where(and(eq(clientOrg.id, id), isNull(clientOrg.deletedAt)))
		.limit(1);
	return record;
}

/** 组织不存在或已删除时抛错 */
export async function assertClientOrgExists(
	orgId: string,
): Promise<ClientOrgRecord> {
	const record = await getClientOrg(orgId);
	if (!record) throw new Error("组织不存在或已删除");
	return record;
}

/** 编码在未删组织内必须唯一 */
async function assertOrgCodeAvailable(code: string, excludeId?: ExcludeId) {
	const [conflict] = await db
		.select({ id: clientOrg.id })
		.from(clientOrg)
		.where(
			and(
				eq(clientOrg.code, code),
				isNull(clientOrg.deletedAt),
				excludeId ? ne(clientOrg.id, excludeId) : undefined,
			),
		)
		.limit(1);
	if (conflict) throw new Error(`组织编码「${code}」已存在`);
}

/** 名称在未删组织内不重名（编码才是业务唯一键，名称仅做可读性校验） */
async function assertOrgNameAvailable(name: string, excludeId?: ExcludeId) {
	const [conflict] = await db
		.select({ id: clientOrg.id })
		.from(clientOrg)
		.where(
			and(
				eq(clientOrg.name, name),
				isNull(clientOrg.deletedAt),
				excludeId ? ne(clientOrg.id, excludeId) : undefined,
			),
		)
		.limit(1);
	if (conflict) throw new Error(`组织名称「${name}」已存在`);
}

export async function createClientOrg(input: CreateClientOrgInput) {
	await assertOrgCodeAvailable(input.code);
	await assertOrgNameAvailable(input.name);

	const [record] = await db
		.insert(clientOrg)
		.values({
			code: input.code,
			name: input.name,
			description: input.description ?? null,
			sortOrder: input.sortOrder ?? 0,
		})
		.returning(clientOrgSafeCols);
	await clearClientOrgCache();
	return record;
}

export async function updateClientOrg(id: string, input: UpdateClientOrgInput) {
	const existing = await getClientOrg(id);
	if (!existing) throw new Error("组织不存在或已删除");

	if (input.code !== undefined) await assertOrgCodeAvailable(input.code, id);
	if (input.name !== undefined) await assertOrgNameAvailable(input.name, id);

	const [record] = await db
		.update(clientOrg)
		.set({
			...(input.code !== undefined && { code: input.code }),
			...(input.name !== undefined && { name: input.name }),
			...(input.description !== undefined && {
				description: input.description,
			}),
			...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
			updatedAt: new Date(),
		})
		.where(and(eq(clientOrg.id, id), isNull(clientOrg.deletedAt)))
		.returning(clientOrgSafeCols);
	await clearClientOrgCache();
	return record;
}

/**
 * 删除组织（软删除）
 * 组织下仍有未删部门时拒绝——部门必属某组织，组织为空才可删（也就不会有用户归属残留）
 */
export async function deleteClientOrg(id: string): Promise<boolean> {
	const existing = await getClientOrg(id);
	if (!existing) return false;

	const deptCount = await db.$count(
		db
			.select()
			.from(clientDept)
			.where(and(eq(clientDept.orgId, id), isNull(clientDept.deletedAt))),
	);
	if (deptCount > 0) throw new Error("该组织下仍有部门，请先删除或迁移部门");

	await db
		.update(clientOrg)
		.set({ deletedAt: new Date() })
		.where(eq(clientOrg.id, id));
	await clearClientOrgCache();
	return true;
}

/** 组织同级排序：按给定顺序整体重写 sortOrder */
export async function reorderClientOrgs(orderedIds: string[]): Promise<void> {
	const rows = await getAllClientOrgs();
	const known = new Set(rows.map((row) => row.id));
	const unknown = orderedIds.filter((id) => !known.has(id));
	if (unknown.length > 0) throw new Error("存在无效或已删除的组织");

	await db.transaction(async (tx) => {
		for (const [index, id] of orderedIds.entries()) {
			await tx
				.update(clientOrg)
				.set({ sortOrder: index, updatedAt: new Date() })
				.where(eq(clientOrg.id, id));
		}
	});
	await clearClientOrgCache();
}
