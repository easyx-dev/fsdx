/**
 * 数据权限（行级）条件模型
 *
 * 与功能权限正交：功能权限决定「能不能用这个功能」，数据权限决定「能看到哪些行」。
 * 这里产出与 ORM 无关的条件描述，由宿主翻译为 SQL；同时提供纯函数判定，
 * 供客户端列表预判与单元测试使用（无需数据库）。
 *
 * 横切要求（最易漏，必须同时生效）：表单列表、统计、导出、待办、自动化 update_record、
 * 打印、报表 dataset、实例详情——任何一处漏掉即越权取数。
 *
 * 「本人」范围同时覆盖两种语义：我提交的、以及我是负责人的（后者依据表单声明的
 * ownerFieldKey），两者取并集更符合 OA 直觉。
 */

import type { FormSchema } from "./form.types";

/** 数据范围类型 */
export const DATA_SCOPE_KINDS = [
	"all",
	"dept",
	"dept_and_children",
	"self",
	"custom_depts",
] as const;
export type DataScopeKind = (typeof DATA_SCOPE_KINDS)[number];

/** 角色或表单级的数据范围配置 */
export interface DataScopeRule {
	scope: DataScopeKind;
	/** custom_depts 时生效：允许访问的部门 refId 列表 */
	deptIds?: readonly string[];
}

/** 调用者上下文：由鉴权层提供（不得在判定函数内部读取 cookie 或全局态） */
export interface DataScopeActor {
	userId: string;
	/** 主部门 refId */
	primaryDeptId?: string;
	/** 可访问的部门 refId 集合（含子树，由宿主用部门树展开后传入） */
	deptIds?: readonly string[];
	/** Root 用户跳过数据权限 */
	isRoot?: boolean;
}

/** 单一判定分支 */
export type DataScopeClause =
	| { kind: "submitter"; userId: string }
	| { kind: "ownerField"; fieldKey: string; userId: string }
	| { kind: "submitterDept"; deptIds: readonly string[] };

/** 完整条件：all 或任一分支命中 */
export type DataScopeCondition =
	| { kind: "all" }
	| { kind: "anyOf"; clauses: readonly DataScopeClause[] };

/** 判定所需的记录形态 */
export interface DataScopeRecord {
	submitterId?: string | null;
	/** 提交人主部门 refId（宿主查询时 join 得到） */
	submitterDeptId?: string | null;
	data?: Readonly<Record<string, unknown>> | null;
}

/**
 * 由范围规则与调用者上下文推导条件
 *
 * @param schema 表单定义（`self` 需要 ownerFieldKey 才能覆盖「我是负责人」）
 * @param rule 生效的范围规则；null 表示无配置，按 all 处理
 * @param actor 调用者上下文
 * @param subtreeDeptIds `dept_and_children` 所需的后代部门集合（由宿主用部门树展开）
 */
export function buildDataScopeCondition(
	schema: FormSchema | undefined,
	rule: DataScopeRule | null | undefined,
	actor: DataScopeActor,
	subtreeDeptIds?: readonly string[],
): DataScopeCondition {
	if (actor.isRoot) return { kind: "all" };
	if (!rule || rule.scope === "all") return { kind: "all" };

	switch (rule.scope) {
		case "self": {
			const clauses: DataScopeClause[] = [
				{ kind: "submitter", userId: actor.userId },
			];
			const ownerField = schema?.ownerFieldKey;
			if (ownerField) {
				clauses.push({
					kind: "ownerField",
					fieldKey: ownerField,
					userId: actor.userId,
				});
			}
			return { kind: "anyOf", clauses };
		}
		case "dept": {
			const deptIds = actor.primaryDeptId ? [actor.primaryDeptId] : [];
			return deptIds.length === 0
				? { kind: "anyOf", clauses: [] }
				: { kind: "anyOf", clauses: [{ kind: "submitterDept", deptIds }] };
		}
		case "dept_and_children": {
			const deptIds = subtreeDeptIds?.length
				? subtreeDeptIds
				: (actor.deptIds ?? []);
			return deptIds.length === 0
				? { kind: "anyOf", clauses: [] }
				: { kind: "anyOf", clauses: [{ kind: "submitterDept", deptIds }] };
		}
		case "custom_depts": {
			const deptIds = rule.deptIds ?? [];
			return deptIds.length === 0
				? { kind: "anyOf", clauses: [] }
				: { kind: "anyOf", clauses: [{ kind: "submitterDept", deptIds }] };
		}
	}
}

/** 取记录中 ownerFieldKey 的值并归一为单个 refId */
function ownerIdOf(
	record: DataScopeRecord,
	fieldKey: string,
): string | undefined {
	const value = record.data?.[fieldKey];
	if (typeof value === "string") return value;
	if (Array.isArray(value) && typeof value[0] === "string") return value[0];
	return undefined;
}

/**
 * 纯函数判定：条件是否允许访问该记录
 * 「anyOf 且 clauses 为空」表示无任何可用范围——按拒绝处理（fail-closed），
 * 避免配置缺失变成越权入口。
 */
export function matchesDataScope(
	condition: DataScopeCondition,
	record: DataScopeRecord,
): boolean {
	if (condition.kind === "all") return true;
	return condition.clauses.some((clause) => {
		switch (clause.kind) {
			case "submitter":
				return record.submitterId === clause.userId;
			case "ownerField":
				return ownerIdOf(record, clause.fieldKey) === clause.userId;
			case "submitterDept":
				return Boolean(
					record.submitterDeptId &&
						clause.deptIds.includes(record.submitterDeptId),
				);
			default:
				// 未知分支按拒绝处理：数据权限宁可少放行，不可多放行
				return false;
		}
	});
}

/** 条件是否等价于「全部可见」（宿主可据此跳过范围条件拼装） */
export function isFullAccess(condition: DataScopeCondition): boolean {
	return condition.kind === "all";
}
