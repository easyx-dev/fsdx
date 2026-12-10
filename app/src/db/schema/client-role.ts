/**
 * 客户端角色表
 */
import { jsonb, pgTable, text, varchar } from "drizzle-orm/pg-core";
import { pk, softDelete, timestamps } from "./columns";

/**
 * 行级数据范围取值
 *
 * 与功能权限正交：功能权限决定「能不能用这个功能」，数据范围决定「能看到哪些行」。
 * 基座只定义取值与存储形态，具体如何翻译成查询条件由衍生项目实现
 * （基座通过 `setClientRoleHooks` 暴露变更通知，不内置任何业务判定）。
 */
export const DATA_SCOPE_KINDS = [
	"all",
	"dept",
	"dept_and_children",
	"self",
	"custom_depts",
] as const;

/** 数据范围类型 */
export type DataScopeKind = (typeof DATA_SCOPE_KINDS)[number];

/** 角色默认数据范围：`custom_depts` 时以 `deptIds` 指定部门 */
export interface DataScopeRule {
	scope: DataScopeKind;
	/** custom_depts 时生效：允许访问的部门 refId 列表 */
	deptIds?: readonly string[];
}

export const clientRole = pgTable("client_role", {
	...pk(),
	name: varchar({ length: 50 }).unique().notNull(),
	slug: varchar({ length: 50 }).unique().notNull(),
	permissions: jsonb().$type<string[]>().default([]).notNull(),
	/**
	 * 数据权限（行级）默认范围：与功能权限正交。
	 * 业务级可用更细的配置覆盖本值。
	 */
	dataScope: jsonb("data_scope").$type<DataScopeRule>(),
	description: text(),
	...timestamps(),
	...softDelete(),
});
