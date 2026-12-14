/**
 * 客户端角色管理：CRUD 操作
 */
import { and, eq, ilike, isNull, or } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db/index";
import { clientRole, clientUser } from "#/db/schema";
import { clearClientUserCache } from "#/services/client-auth/client-auth.server";
import { assertClientDeptsExist } from "#/services/client-dept/client-dept.server";
import { logger } from "#/shared-services/logger";
import {
	buildSortClause,
	executePaginatedQuery,
	jsonbArrayContains,
	notDeleted,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import type {
	clientRoleCreateSchema,
	clientRoleListSchema,
	clientRoleUpdateSchema,
} from "./client-role.schemas";

export type ClientRoleRecord = typeof clientRole.$inferSelect;

/** 新建角色入参（schema 单一来源） */
export type CreateClientRoleInput = z.infer<typeof clientRoleCreateSchema>;

/** 更新角色入参（不含 id，id 由服务层独立参数传递） */
export type UpdateClientRoleInput = Omit<
	z.infer<typeof clientRoleUpdateSchema>,
	"id"
>;

/** 角色列表查询参数（分页、关键词、排序） */
export type ClientRoleListParams = z.infer<typeof clientRoleListSchema>;

/**
 * 角色变更钩子：表单数据范围与权限行依赖角色配置，由宿主（bootstrap）注入，
 * 本模块不反向依赖表单引擎。
 */
export interface ClientRoleHooks {
	/** 角色默认数据范围变更后：已缓存的数据范围条件失效 */
	onRoleDataScopeChanged?: () => void;
	/** 角色删除后：清理该角色在表单侧遗留的权限行 */
	onRoleDeleted?: (roleId: string) => Promise<void> | void;
}

let hooks: ClientRoleHooks = {};

/** 注入宿主能力（幂等覆盖，不累积） */
export function setClientRoleHooks(next: ClientRoleHooks): void {
	hooks = next;
}

/** 角色关键词搜索条件（名称 / 标识模糊匹配） */
function keywordCondition(keyword?: string) {
	return keyword
		? or(
				ilike(clientRole.name, `%${keyword}%`),
				ilike(clientRole.slug, `%${keyword}%`),
			)
		: undefined;
}

/** 获取角色列表（支持关键词搜索、分页与排序） */
export async function getClientRoleList(params?: ClientRoleListParams) {
	const {
		keyword,
		page = 1,
		pageSize = 20,
		sortField,
		sortOrder,
	} = params ?? {};
	const offset = paginationOffset(page, pageSize);

	const whereCondition = and(
		notDeleted(clientRole.deletedAt),
		keywordCondition(keyword),
	);

	// 排序字段安全映射，仅允许已知列
	const sortFieldMap = {
		name: clientRole.name,
		slug: clientRole.slug,
		createdAt: clientRole.createdAt,
		updatedAt: clientRole.updatedAt,
	};
	const direction = buildSortClause(
		sortFieldMap,
		sortField,
		sortOrder,
		"createdAt",
	);

	return executePaginatedQuery(
		db
			.select()
			.from(clientRole)
			.where(whereCondition)
			.orderBy(direction)
			.limit(pageSize)
			.offset(offset),
		db.$count(db.select().from(clientRole).where(whereCondition)),
		page,
		pageSize,
	);
}

/** 获取全部角色（不分页，供表单角色下拉使用） */
export async function getAllClientRoles() {
	return db
		.select()
		.from(clientRole)
		.where(notDeleted(clientRole.deletedAt))
		.orderBy(clientRole.createdAt);
}

/** 获取单个角色（仅内部使用） */
async function getClientRole(id: string) {
	const [record] = await db
		.select()
		.from(clientRole)
		.where(and(eq(clientRole.id, id), isNull(clientRole.deletedAt)))
		.limit(1);
	return record;
}

export async function createClientRole(input: CreateClientRoleInput) {
	if (input.dataScope?.scope === "custom_depts") {
		await assertClientDeptsExist(input.dataScope.deptIds ?? []);
	}
	const [record] = await db
		.insert(clientRole)
		.values({
			name: input.name,
			slug: input.slug,
			permissions: input.permissions,
			dataScope: input.dataScope,
			description: input.description ?? null,
		})
		.returning();
	return record;
}

export async function updateClientRole(
	id: string,
	input: UpdateClientRoleInput,
) {
	if (input.dataScope?.scope === "custom_depts") {
		await assertClientDeptsExist(input.dataScope.deptIds ?? []);
	}
	const [record] = await db
		.update(clientRole)
		.set({
			...(input.name !== undefined && { name: input.name }),
			...(input.slug !== undefined && { slug: input.slug }),
			...(input.permissions !== undefined && {
				permissions: input.permissions,
			}),
			...(input.dataScope !== undefined && {
				dataScope: input.dataScope,
			}),
			...(input.description !== undefined && {
				description: input.description,
			}),
			updatedAt: new Date(),
		})
		.where(and(eq(clientRole.id, id), isNull(clientRole.deletedAt)))
		.returning();
	// 角色默认范围变化后，已缓存的数据范围条件立即失效
	if (record && input.dataScope !== undefined) hooks.onRoleDataScopeChanged?.();
	return record;
}

/**
 * 删除角色（软删除）
 *
 * 一并摘除用户对该角色的引用：残留的 id 会随用户长期携带，没有其他回收时机。
 * 宿主派生的权限配置等数据由 `onRoleDeleted` 钩子自行清理（基座不内置业务判定）。
 */
export async function deleteClientRole(id: string): Promise<boolean> {
	const existing = await getClientRole(id);
	if (!existing) return false;

	let holderIds: string[] = [];
	await db.transaction(async (tx) => {
		const holders = await tx
			.select({ id: clientUser.id, clientRoleIds: clientUser.clientRoleIds })
			.from(clientUser)
			.where(jsonbArrayContains(clientUser.clientRoleIds, id));
		holderIds = holders.map((holder) => holder.id);

		await tx
			.update(clientRole)
			.set({ deletedAt: new Date() })
			.where(eq(clientRole.id, id));
		for (const holder of holders) {
			await tx
				.update(clientUser)
				.set({
					clientRoleIds: holder.clientRoleIds.filter((roleId) => roleId !== id),
					updatedAt: new Date(),
				})
				.where(eq(clientUser.id, holder.id));
		}
	});

	for (const userId of holderIds) await clearClientUserCache(userId);
	await hooks.onRoleDeleted?.(id);
	logger.info(
		{ roleId: id, detachedUsers: holderIds.length },
		"删除客户端角色：已摘除用户引用",
	);
	return true;
}
