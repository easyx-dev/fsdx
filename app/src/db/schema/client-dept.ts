/**
 * 客户端部门表：组织内的自引用树
 *
 * `path` 为物化路径（`/祖先id/…/自身id/`），子树查询走前缀匹配；
 * 层级由路径段数推导，不单独存 level 列。
 */
import { sql } from "drizzle-orm";
import {
	type AnyPgColumn,
	index,
	pgTable,
	text,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clientOrg } from "./client-org";
import { clientUser } from "./client-user";
import { pk, softDelete, sortable, timestamps } from "./columns";

export const clientDept = pgTable(
	"client_dept",
	{
		...pk(),
		orgId: uuid("org_id")
			.references(() => clientOrg.id)
			.notNull(),
		code: varchar({ length: 50 }).notNull(),
		name: varchar({ length: 50 }).notNull(),
		parentId: uuid("parent_id").references((): AnyPgColumn => clientDept.id),
		path: varchar({ length: 500 }).notNull(),
		...sortable(),
		leaderUserId: uuid("leader_user_id").references(() => clientUser.id),
		description: text(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		// 部门编码在组织内唯一；软删除后允许复用
		uniqueIndex("uq_client_dept_org_code")
			.on(table.orgId, table.code)
			.where(sql`${table.deletedAt} is null`),
		index("idx_client_dept_org").on(table.orgId),
		index("idx_client_dept_parent").on(table.parentId),
		index("idx_client_dept_path").on(table.path),
	],
);
