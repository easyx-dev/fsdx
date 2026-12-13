/**
 * 开放 API 接入应用（OAuth client）
 *
 * 双轨令牌：client_type = user 绑定某个站内用户（令牌代表该用户、继承其角色权限），
 * application 不绑用户（app-only，等价系统管理员）。凭证明文存储：
 * 创建/轮换时回显一次，列表页可手动点击「查看」按需读取（每次查看记审计）。
 */

import {
	boolean,
	index,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clientUser } from "./client-user";
import { pk, softDelete, timestamps } from "./columns";

/** 接入应用的令牌类型：用户令牌 / 应用令牌 */
export type ClientType = "user" | "application";

/** 开放 API 接入应用 */
export const apiClient = pgTable(
	"api_client",
	{
		...pk(),
		name: varchar("name", { length: 100 }).notNull(),
		description: text("description"),
		/** OAuth client id（公开标识，可写入配置） */
		clientId: varchar("client_id", { length: 64 }).notNull(),
		/** OAuth client secret（明文，仅管理端可见；列表只展示前缀） */
		clientSecret: varchar("client_secret", { length: 128 }).notNull(),
		/** 令牌类型：user 代表绑定用户，application 为 app-only */
		clientType: varchar("client_type", { length: 16 })
			.$type<ClientType>()
			.default("user")
			.notNull(),
		/** 所有者：用户令牌必填；应用令牌为空 */
		clientUserId: uuid("client_user_id").references(() => clientUser.id, {
			onDelete: "set null",
		}),
		isEnabled: boolean("is_enabled").default(true).notNull(),
		lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		uniqueIndex("uq_api_client_client_id").on(table.clientId),
		index("idx_api_client_owner").on(table.clientUserId),
		index("idx_api_client_type_enabled").on(table.clientType, table.isEnabled),
	],
);
