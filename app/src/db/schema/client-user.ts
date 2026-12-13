/**
 * 客户端用户表
 */
import {
	type AnyPgColumn,
	boolean,
	index,
	jsonb,
	pgTable,
	timestamp,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { pk, softDelete, timestamps } from "./columns";

export const clientUser = pgTable(
	"client_user",
	{
		...pk(),
		username: varchar({ length: 50 }).unique().notNull(),
		email: varchar({ length: 255 }).unique().notNull(),
		passwordHash: varchar("password_hash", { length: 255 }).notNull(),
		avatar: varchar({ length: 500 }),
		clientRoleIds: jsonb("client_role_ids")
			.$type<string[]>()
			.default([])
			.notNull(),
		status: varchar({ length: 20 }).default("active").notNull(),
		emailVerified: boolean("email_verified").default(false).notNull(),
		/**
		 * 直属上级（人员汇报关系）
		 * 与 client_dept.leader_user_id（部门负责人）是两回事：后者是部门属性，
		 * 前者是人员之间的汇报线，两者可以是不同的人。人员类公式（MY_LEADER）
		 * 与将来的审批人解析都依赖它。
		 */
		leaderUserId: uuid("leader_user_id").references(
			(): AnyPgColumn => clientUser.id,
		),
		lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
		...timestamps(),
		...softDelete(),
	},
	(table) => [index("idx_client_user_leader").on(table.leaderUserId)],
);
