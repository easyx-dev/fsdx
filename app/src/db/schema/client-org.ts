/**
 * 客户端组织表：扁平组织（公司 / 单位），部门树的顶层容器
 */
import { sql } from "drizzle-orm";
import { pgTable, text, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { pk, softDelete, sortable, timestamps } from "./columns";

export const clientOrg = pgTable(
	"client_org",
	{
		...pk(),
		code: varchar({ length: 50 }).notNull(),
		name: varchar({ length: 50 }).notNull(),
		description: text(),
		...sortable(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		// 编码是对外唯一标识；软删除后允许复用同一编码，故用部分唯一索引
		uniqueIndex("uq_client_org_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
	],
);
