/**
 * 权限解析：字段级权限（列）与数据权限（行）
 *
 * 两条硬约束：
 * 1. **访问级别必须由服务端按当前用户角色计算后下发**，渲染器只消费不推导——
 *    否则前端可自行放宽限制。
 * 2. 判定函数显式接收调用者上下文，不读 cookie / request 全局态，
 *    将来接开放 API 时用 API Key 解析出的身份构造同样的上下文即可复用。
 *
 * 多角色合并按「最宽松」：write > read > hidden、all > 其它范围。
 * 这与功能权限的并集语义一致（角色是叠加授权，不是限制叠加）。
 */

import {
	buildDataScopeCondition,
	type DataScopeCondition,
	type DataScopeRule,
	type FieldAccess,
	type FormSchema,
} from "@fsdx/form-engine/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	clientRole,
	formDataPermission,
	formFieldPermission,
} from "#/db/schema";
import { assertClientDeptsExist } from "#/services/client-dept/client-dept.server";
import { clearNamespace } from "#/shared-services/cache";
import {
	FORM_SCOPE_CACHE_TTL,
	formDataScopeCache,
} from "./form-permission.cache";

/** 调用者上下文 */
export interface ActorContext {
	userId: string;
	roleIds: readonly string[];
	/** 主部门 */
	primaryDeptId?: string;
	/** 可访问部门（含子树） */
	deptIds?: readonly string[];
	/** 直属上级 */
	leaderId?: string;
	isRoot?: boolean;
}

/** 字段访问级别取值顺序：数值越大越宽松 */
const ACCESS_RANK: Record<FieldAccess, number> = {
	hidden: 0,
	read: 1,
	write: 2,
};

/** 合并两条范围规则：all 优先，否则取并集 */
function mergeScopeRules(
	rules: readonly DataScopeRule[],
): DataScopeRule | null {
	if (rules.length === 0) return null;
	if (rules.some((rule) => rule.scope === "all")) return { scope: "all" };

	// 非 all 的规则合并为 custom_depts（把各自的部门集合并起来）；
	// self 类规则无法与部门集合合并，保守取第一条 self
	const self = rules.find((rule) => rule.scope === "self");
	if (self) return self;

	const deptIds = new Set<string>();
	for (const rule of rules) {
		for (const deptId of rule.deptIds ?? []) deptIds.add(deptId);
	}
	return { scope: "custom_depts", deptIds: [...deptIds] };
}

/** 解析数据权限（行级）条件：表单级配置优先于角色默认，多角色取最宽松 */
export async function resolveDataScope(args: {
	definitionId: string;
	schema: FormSchema;
	actor: ActorContext;
}): Promise<DataScopeCondition> {
	const cacheKey = `${args.definitionId}:${args.actor.userId}`;
	const cached = await formDataScopeCache.getItem(cacheKey);
	if (cached) return cached;

	const condition = ensureFailClosed(await computeDataScopeCondition(args));
	await formDataScopeCache.setItem(cacheKey, condition, {
		ttl: FORM_SCOPE_CACHE_TTL,
	});
	return condition;
}

/**
 * 解析主流程（不含缓存）
 *
 * 角色与表单级覆盖都 join 未删角色校验：角色软删后其残留配置不得再生效，
 * 否则「删角色」会静默失效，反而扩大可见范围。
 */
async function computeDataScopeCondition(args: {
	definitionId: string;
	schema: FormSchema;
	actor: ActorContext;
}): Promise<DataScopeCondition> {
	if (args.actor.isRoot) return { kind: "all" };
	if (args.actor.roleIds.length === 0) return { kind: "anyOf", clauses: [] };

	const overrides = await db
		.select({
			scope: formDataPermission.scope,
			customDeptIds: formDataPermission.customDeptIds,
		})
		.from(formDataPermission)
		.innerJoin(clientRole, eq(clientRole.id, formDataPermission.roleId))
		.where(
			and(
				eq(formDataPermission.definitionId, args.definitionId),
				inArray(formDataPermission.roleId, [...args.actor.roleIds]),
				isNull(clientRole.deletedAt),
			),
		);

	let rules: DataScopeRule[] = overrides.map((row) => ({
		scope: row.scope,
		deptIds: row.customDeptIds ?? undefined,
	}));

	if (rules.length === 0) {
		// 无表单级配置时退回角色默认范围
		const roles = await db
			.select({ dataScope: clientRole.dataScope })
			.from(clientRole)
			.where(
				and(
					inArray(clientRole.id, [...args.actor.roleIds]),
					isNull(clientRole.deletedAt),
				),
			);
		rules = roles
			.map((row) => row.dataScope)
			.filter((rule): rule is DataScopeRule => Boolean(rule));
	}

	const merged = mergeScopeRules(rules);
	return buildDataScopeCondition(
		args.schema,
		merged,
		{
			userId: args.actor.userId,
			primaryDeptId: args.actor.primaryDeptId,
			deptIds: args.actor.deptIds,
			isRoot: args.actor.isRoot,
		},
		args.actor.deptIds,
	);
}

/**
 * 空分支条件按 fail-closed 处理
 * buildDataScopeCondition 在「无可用部门」时会返回空 anyOf，
 * 这里保持原样——翻译层会把它映射为 false（拒绝），不在此处放宽
 */
function ensureFailClosed(condition: DataScopeCondition): DataScopeCondition {
	return condition;
}

/**
 * 解析字段级权限映射：key → access
 * 未配置的字段默认可写；多角色取最宽松
 */
export async function resolveFieldAccessMap(args: {
	definitionId: string;
	roleIds: readonly string[];
}): Promise<Record<string, FieldAccess>> {
	if (args.roleIds.length === 0) return {};

	const rows = await db
		.select({
			fieldKey: formFieldPermission.fieldKey,
			access: formFieldPermission.access,
		})
		.from(formFieldPermission)
		.where(
			and(
				eq(formFieldPermission.definitionId, args.definitionId),
				inArray(formFieldPermission.roleId, [...args.roleIds]),
			),
		);

	const result: Record<string, FieldAccess> = {};
	for (const row of rows) {
		const current = result[row.fieldKey];
		if (!current || ACCESS_RANK[row.access] > ACCESS_RANK[current]) {
			result[row.fieldKey] = row.access;
		}
	}
	return result;
}

/** 列表：字段级权限（管理端配置页） */
export async function listFieldPermissions(definitionId: string) {
	return db
		.select({
			id: formFieldPermission.id,
			roleId: formFieldPermission.roleId,
			fieldKey: formFieldPermission.fieldKey,
			access: formFieldPermission.access,
		})
		.from(formFieldPermission)
		.where(eq(formFieldPermission.definitionId, definitionId));
}

/** 列表：数据权限（管理端配置页） */
export async function listDataPermissions(definitionId: string) {
	return db
		.select({
			id: formDataPermission.id,
			roleId: formDataPermission.roleId,
			scope: formDataPermission.scope,
			customDeptIds: formDataPermission.customDeptIds,
		})
		.from(formDataPermission)
		.where(eq(formDataPermission.definitionId, definitionId));
}

/** 保存字段级权限（整表替换，符合配置页的提交语义） */
export async function saveFieldPermissions(input: {
	definitionId: string;
	items: Array<{ roleId: string; fieldKey: string; access: FieldAccess }>;
}): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.delete(formFieldPermission)
			.where(eq(formFieldPermission.definitionId, input.definitionId));
		if (input.items.length > 0) {
			await tx.insert(formFieldPermission).values(
				input.items.map((item) => ({
					definitionId: input.definitionId,
					roleId: item.roleId,
					fieldKey: item.fieldKey,
					access: item.access,
				})),
			);
		}
	});
}

/** 保存数据权限（整表替换） */
export async function saveDataPermissions(input: {
	definitionId: string;
	items: Array<{
		roleId: string;
		scope: DataScopeRule["scope"];
		customDeptIds?: string[];
	}>;
}): Promise<void> {
	await assertClientDeptsExist(
		input.items.flatMap((item) => item.customDeptIds ?? []),
	);
	await db.transaction(async (tx) => {
		await tx
			.delete(formDataPermission)
			.where(eq(formDataPermission.definitionId, input.definitionId));
		if (input.items.length > 0) {
			await tx.insert(formDataPermission).values(
				input.items.map((item) => ({
					definitionId: input.definitionId,
					roleId: item.roleId,
					scope: item.scope,
					customDeptIds: item.customDeptIds,
				})),
			);
		}
	});
	await clearFormDataScopeCache();
}

/** 失效数据权限解析缓存（角色 / 部门 / 归属 / 权限配置变更后调用） */
export async function clearFormDataScopeCache(): Promise<void> {
	await clearNamespace(formDataScopeCache);
}

/**
 * 移除部门引用：清理角色默认范围与表单级覆盖里指向该部门的 deptIds
 *
 * 部门为软删，引用不清会永久残留；重建部门得到新 id 时旧配置还会静默失效。
 * 清理后 custom_depts 可能变空集——保留该规则（fail-closed）比退回角色默认更安全。
 */
export async function removeDeptFromDataScopes(
	deptId: string,
): Promise<{ roleRules: number; overrides: number }> {
	let roleRules = 0;
	let overrides = 0;

	await db.transaction(async (tx) => {
		const roleRows = await tx
			.select({ id: clientRole.id, dataScope: clientRole.dataScope })
			.from(clientRole)
			.where(sql`${clientRole.dataScope}->>'scope' = 'custom_depts'`);

		for (const row of roleRows) {
			const deptIds = row.dataScope?.deptIds ?? [];
			if (!deptIds.includes(deptId)) continue;
			await tx
				.update(clientRole)
				.set({
					dataScope: {
						scope: "custom_depts",
						deptIds: deptIds.filter((id) => id !== deptId),
					},
					updatedAt: new Date(),
				})
				.where(eq(clientRole.id, row.id));
			roleRules += 1;
		}

		const overrideRows = await tx
			.select({
				id: formDataPermission.id,
				customDeptIds: formDataPermission.customDeptIds,
			})
			.from(formDataPermission)
			.where(
				sql`${formDataPermission.customDeptIds} @> ${JSON.stringify([deptId])}::jsonb`,
			);

		for (const row of overrideRows) {
			await tx
				.update(formDataPermission)
				.set({
					customDeptIds: (row.customDeptIds ?? []).filter(
						(id) => id !== deptId,
					),
					updatedAt: new Date(),
				})
				.where(eq(formDataPermission.id, row.id));
			overrides += 1;
		}
	});

	if (roleRules > 0 || overrides > 0) await clearFormDataScopeCache();
	return { roleRules, overrides };
}

/** 删除角色时清理其表单权限残留行（字段级 + 数据权限） */
export async function removeRolePermissions(roleId: string): Promise<void> {
	await db.transaction(async (tx) => {
		await tx
			.delete(formDataPermission)
			.where(eq(formDataPermission.roleId, roleId));
		await tx
			.delete(formFieldPermission)
			.where(eq(formFieldPermission.roleId, roleId));
	});
	await clearFormDataScopeCache();
}
