/**
 * 站内信服务层：写入、查询、标记已读、删除
 *
 * 只负责「必须留下的记录」。外发渠道属推送域（services/push），编排在 services/notify——
 * 站内信不反向依赖推送，否则「记录」会被「可能失败的传输」绑住。
 */
import { and, desc, eq, ilike, inArray, or, type SQL } from "drizzle-orm";
import { type Db, db, type Tx } from "#/db/index";
import {
	adminUser,
	clientUser,
	type MessageCategory,
	type MessageStatus,
	message,
} from "#/db/schema";
import {
	DEFAULT_PAGE,
	DEFAULT_PAGE_SIZE,
	executePaginatedQuery,
	notDeleted,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import type { PaginatedResult } from "#/types/query";
import type { UserRef, UserType } from "#/types/user";

/** 写入站内信参数 */
export interface WriteInboxParams {
	user: UserRef;
	title: string;
	content?: string;
	category?: MessageCategory;
	link?: string;
}

/** 收件箱查询参数 */
export interface GetMessagesParams {
	user: UserRef;
	status?: MessageStatus;
	page?: number;
	pageSize?: number;
}

/** 管理端全量列表查询参数 */
export interface ListMessagesParams {
	userType?: UserType;
	status?: MessageStatus;
	category?: MessageCategory;
	keyword?: string;
	page?: number;
	pageSize?: number;
}

/** 接收者候选（发送消息表单的选择器数据源） */
export interface RecipientOption {
	id: string;
	label: string;
}

/** 消息行数据 */
export type MessageRecord = typeof message.$inferSelect;

/** 消息行（含用户名称，管理列表展示用） */
export type MessageWithUser = typeof message.$inferSelect & {
	userName: string;
};

/** 用户维度查询条件：用户定位 + 排除软删除 */
function userConditions(user: UserRef): SQL[] {
	return [
		eq(message.userType, user.type),
		eq(message.userId, user.id),
		notDeleted(message.deletedAt),
	];
}

/**
 * 写一条站内信（不含外发：外发由 services/notify 编排）
 *
 * `executor` 可传事务客户端：站内信必须与业务状态同生共死的场景（审批派发）要在
 * 业务事务内落库，否则业务回滚会留下孤儿站内信、或业务已提交而站内信丢失。
 */
export async function writeInbox(
	params: WriteInboxParams,
	executor: Db | Tx = db,
): Promise<string> {
	const [record] = await executor
		.insert(message)
		.values({
			userId: params.user.id,
			userType: params.user.type,
			title: params.title,
			content: params.content ?? null,
			category: params.category ?? "system",
			status: "unread",
			relatedLink: params.link ?? null,
		})
		.returning({ id: message.id });
	return record.id;
}

/** 批量写站内信，返回写入条数（同上，可传事务客户端） */
export async function writeInboxBatch(
	items: WriteInboxParams[],
	executor: Db | Tx = db,
): Promise<number> {
	if (items.length === 0) return 0;
	const rows = items.map((item) => ({
		userId: item.user.id,
		userType: item.user.type,
		title: item.title,
		content: item.content ?? null,
		category: item.category ?? "system",
		status: "unread" as const,
		relatedLink: item.link ?? null,
	}));
	const result = await executor.insert(message).values(rows);
	return result.rowCount ?? rows.length;
}

/**
 * 分页查询用户消息列表
 */
export async function getMessages(
	params: GetMessagesParams,
): Promise<PaginatedResult<typeof message.$inferSelect>> {
	const page = params.page ?? DEFAULT_PAGE;
	const pageSize = params.pageSize ?? DEFAULT_PAGE_SIZE;
	const offset = paginationOffset(page, pageSize);

	const conditions = userConditions(params.user);

	if (params.status) {
		conditions.push(eq(message.status, params.status));
	}

	const whereCondition = and(...conditions);

	return executePaginatedQuery(
		db
			.select()
			.from(message)
			.where(whereCondition)
			.orderBy(desc(message.createdAt))
			.limit(pageSize)
			.offset(offset),
		db.$count(db.select().from(message).where(whereCondition)),
		page,
		pageSize,
	);
}

/**
 * 获取用户未读消息数量
 */
export async function getUnreadCount(user: UserRef): Promise<number> {
	return db.$count(
		db
			.select()
			.from(message)
			.where(and(...userConditions(user), eq(message.status, "unread"))),
	);
}

/**
 * 标记单条消息为已读
 */
export async function markAsRead(id: string, user: UserRef): Promise<boolean> {
	const result = await db
		.update(message)
		.set({ status: "read", updatedAt: new Date() })
		.where(and(eq(message.id, id), ...userConditions(user)));

	return (result.rowCount ?? 0) > 0;
}

/**
 * 标记用户所有未读消息为已读
 */
export async function markAllRead(user: UserRef): Promise<number> {
	const result = await db
		.update(message)
		.set({ status: "read", updatedAt: new Date() })
		.where(and(...userConditions(user), eq(message.status, "unread")));

	return result.rowCount ?? 0;
}

/**
 * 软删除单条消息（用户维度校验）
 */
export async function deleteMessage(
	id: string,
	user: UserRef,
): Promise<boolean> {
	const result = await db
		.update(message)
		.set({ deletedAt: new Date(), updatedAt: new Date() })
		.where(and(eq(message.id, id), ...userConditions(user)));

	return (result.rowCount ?? 0) > 0;
}

/**
 * 批量解析用户名称（按类型分查后合并）
 */
async function resolveUserNames(
	rows: (typeof message.$inferSelect)[],
): Promise<MessageWithUser[]> {
	const adminIds = rows
		.filter((r) => r.userType === "admin")
		.map((r) => r.userId);
	const clientIds = rows
		.filter((r) => r.userType === "client")
		.map((r) => r.userId);

	const [admins, clients] = await Promise.all([
		adminIds.length > 0
			? db
					.select({ id: adminUser.id, username: adminUser.username })
					.from(adminUser)
					.where(inArray(adminUser.id, adminIds))
			: Promise.resolve([]),
		clientIds.length > 0
			? db
					.select({ id: clientUser.id, username: clientUser.username })
					.from(clientUser)
					.where(inArray(clientUser.id, clientIds))
			: Promise.resolve([]),
	]);

	const nameMap = new Map<string, string>();
	for (const u of admins) nameMap.set(u.id, u.username);
	for (const u of clients) nameMap.set(u.id, u.username);

	return rows.map((row) => ({
		...row,
		userName: nameMap.get(row.userId) ?? "未知用户",
	}));
}

/**
 * 管理端全量分页查询消息（含用户名称）
 */
export async function listMessages(
	params: ListMessagesParams,
): Promise<PaginatedResult<MessageWithUser>> {
	const page = params.page ?? DEFAULT_PAGE;
	const pageSize = params.pageSize ?? DEFAULT_PAGE_SIZE;
	const offset = paginationOffset(page, pageSize);

	const conditions: SQL[] = [notDeleted(message.deletedAt)];
	if (params.userType) {
		conditions.push(eq(message.userType, params.userType));
	}
	if (params.status) {
		conditions.push(eq(message.status, params.status));
	}
	if (params.category) {
		conditions.push(eq(message.category, params.category));
	}
	if (params.keyword) {
		conditions.push(ilike(message.title, `%${params.keyword}%`));
	}

	const whereCondition = and(...conditions);

	const [records, total] = await Promise.all([
		db
			.select()
			.from(message)
			.where(whereCondition)
			.orderBy(desc(message.createdAt))
			.limit(pageSize)
			.offset(offset),
		db.$count(db.select().from(message).where(whereCondition)),
	]);

	const rows = await resolveUserNames(records);
	return { records: rows, total, page, pageSize };
}

/**
 * 管理端强制软删除任意消息（无用户校验）
 */
export async function deleteMessageById(id: string): Promise<boolean> {
	const result = await db
		.update(message)
		.set({ deletedAt: new Date(), updatedAt: new Date() })
		.where(and(eq(message.id, id), notDeleted(message.deletedAt)));

	return (result.rowCount ?? 0) > 0;
}

/**
 * 按类型 + 关键词搜索用户（发送消息表单的收件人选择器数据源）
 */
export async function searchRecipients(params: {
	userType: UserType;
	keyword?: string;
}): Promise<RecipientOption[]> {
	const keyword = `%${params.keyword ?? ""}%`;
	const limit = 20;

	const adminKeywordCondition = or(
		ilike(adminUser.username, keyword),
		ilike(adminUser.email, keyword),
	);
	const clientKeywordCondition = or(
		ilike(clientUser.username, keyword),
		ilike(clientUser.email, keyword),
	);

	if (params.userType === "admin") {
		const rows = await db
			.select({
				id: adminUser.id,
				username: adminUser.username,
				email: adminUser.email,
			})
			.from(adminUser)
			.where(and(notDeleted(adminUser.deletedAt), adminKeywordCondition))
			.limit(limit);
		return rows.map((r) => ({
			id: r.id,
			label: `${r.username}（${r.email}）`,
		}));
	}

	const rows = await db
		.select({
			id: clientUser.id,
			username: clientUser.username,
			email: clientUser.email,
		})
		.from(clientUser)
		.where(and(notDeleted(clientUser.deletedAt), clientKeywordCondition))
		.limit(limit);
	return rows.map((r) => ({ id: r.id, label: `${r.username}（${r.email}）` }));
}
