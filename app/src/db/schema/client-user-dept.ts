/**
 * 客户端用户与部门的关联表：一个用户可属同组织下多个部门，主部门最多一个
 *
 * 不设 `deleted_at`：解除归属即删行，无需恢复语义；软删除会与「主部门部分唯一索引」冲突。
 */
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	pgTable,
	uniqueIndex,
	uuid,
} from "drizzle-orm/pg-core";
import { clientDept } from "./client-dept";
import { clientUser } from "./client-user";
import { pk, timestamps } from "./columns";

export const clientUserDept = pgTable(
	"client_user_dept",
	{
		...pk(),
		userId: uuid("user_id")
			.references(() => clientUser.id)
			.notNull(),
		deptId: uuid("dept_id")
			.references(() => clientDept.id)
			.notNull(),
		isPrimary: boolean("is_primary").default(false).notNull(),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_client_user_dept").on(table.userId, table.deptId),
		// 数据库层面保证每个用户最多一个主部门
		uniqueIndex("uq_client_user_dept_primary")
			.on(table.userId)
			.where(sql`${table.isPrimary} = true`),
		index("idx_client_user_dept_dept").on(table.deptId),
	],
);
