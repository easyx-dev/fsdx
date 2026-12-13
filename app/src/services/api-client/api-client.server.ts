/**
 * 开放 API 接入应用：client 凭证的生成、轮换与校验
 *
 * client_secret 明文存储（列表只回传前缀），完整密钥由创建/轮换一次性返回，
 * 管理页可手动点击「查看」按需读取（SFn 侧记 `reveal_secret` 审计）。
 * 令牌签发与身份解析见 api-client.tokens.server.ts。
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { apiClient, type ClientType } from "#/db/schema";
import {
	LAST_USED_WRITE_WINDOW_SECONDS,
	lastUsedWriteCache,
} from "./api-client.cache";

/** 凭证行 */
export type ApiClientRow = typeof apiClient.$inferSelect;

/** 列表视图：不返回完整 secret */
export interface ApiClientView {
	id: string;
	name: string;
	description: string | null;
	clientId: string;
	clientSecretPrefix: string;
	clientType: ClientType;
	clientUserId: string | null;
	isEnabled: boolean;
	lastUsedAt: Date | null;
	createdAt: Date;
}

/** 新建入参 */
export interface CreateApiClientInput {
	name: string;
	description?: string;
	clientType: ClientType;
	/** 用户令牌必填：所有者 */
	clientUserId?: string;
}

/** secret 前缀长度（列表展示与人工识别用） */
const SECRET_PREFIX_LENGTH = 8;

/** 生成凭证：client_id 公开、client_secret 一次性交付 */
function generateCredentials(): { clientId: string; clientSecret: string } {
	return {
		clientId: `apc_${randomBytes(12).toString("hex")}`,
		clientSecret: `acs_${randomBytes(16).toString("hex")}`,
	};
}

/** 常量时间比较，避免按字符提前返回泄露前缀信息 */
function secretMatches(expected: string, actual: string): boolean {
	const left = Buffer.from(expected, "utf8");
	const right = Buffer.from(actual, "utf8");
	return left.length === right.length && timingSafeEqual(left, right);
}

/** 行 → 列表视图 */
function toView(row: ApiClientRow): ApiClientView {
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		clientId: row.clientId,
		clientSecretPrefix: row.clientSecret.slice(0, SECRET_PREFIX_LENGTH),
		clientType: row.clientType,
		clientUserId: row.clientUserId,
		isEnabled: row.isEnabled,
		lastUsedAt: row.lastUsedAt,
		createdAt: row.createdAt,
	};
}

/** 新建接入应用：返回一次性密钥 */
export async function createApiClient(
	input: CreateApiClientInput,
): Promise<{ id: string; clientId: string; clientSecret: string }> {
	if (input.clientType === "user" && !input.clientUserId) {
		throw new Error("用户令牌必须指定绑定用户");
	}
	const credentials = generateCredentials();
	const [row] = await db
		.insert(apiClient)
		.values({
			name: input.name,
			description: input.description ?? null,
			clientId: credentials.clientId,
			clientSecret: credentials.clientSecret,
			clientType: input.clientType,
			clientUserId: input.clientUserId ?? null,
		})
		.returning({ id: apiClient.id });
	return { id: row.id, ...credentials };
}

/** 轮换密钥：旧 secret 立即失效，已签发令牌仍有效至过期 */
export async function rotateApiClientSecret(
	id: string,
): Promise<{ clientSecret: string } | null> {
	const clientSecret = generateCredentials().clientSecret;
	const rows = await db
		.update(apiClient)
		.set({ clientSecret, updatedAt: new Date() })
		.where(and(eq(apiClient.id, id), isNull(apiClient.deletedAt)))
		.returning({ id: apiClient.id });
	return rows.length > 0 ? { clientSecret } : null;
}

/** 更新名称 / 用途 / 启停 */
export async function updateApiClient(input: {
	id: string;
	name?: string;
	description?: string | null;
	isEnabled?: boolean;
}): Promise<void> {
	const setData: Partial<typeof apiClient.$inferInsert> = {
		updatedAt: new Date(),
	};
	if (input.name !== undefined) setData.name = input.name;
	if (input.description !== undefined) setData.description = input.description;
	if (input.isEnabled !== undefined) setData.isEnabled = input.isEnabled;
	await db
		.update(apiClient)
		.set(setData)
		.where(and(eq(apiClient.id, input.id), isNull(apiClient.deletedAt)));
}

/** 停用并软删：历史调用记录留在审计与外部调用记录里 */
export async function deleteApiClient(id: string): Promise<void> {
	await db
		.update(apiClient)
		.set({ deletedAt: new Date(), isEnabled: false, updatedAt: new Date() })
		.where(eq(apiClient.id, id));
}

/** 列表（可按类型 / 所有者过滤） */
export async function listApiClients(filter: {
	clientType?: ClientType;
	ownerId?: string;
}): Promise<ApiClientView[]> {
	const conditions = [isNull(apiClient.deletedAt)];
	if (filter.clientType)
		conditions.push(eq(apiClient.clientType, filter.clientType));
	if (filter.ownerId)
		conditions.push(eq(apiClient.clientUserId, filter.ownerId));
	const rows = await db
		.select()
		.from(apiClient)
		.where(and(...conditions))
		.orderBy(desc(apiClient.createdAt));
	return rows.map(toView);
}

/** 按 id 取原始行（含停用 / 软删状态判断交给调用方） */
export async function getApiClientById(
	id: string,
): Promise<ApiClientRow | null> {
	const [row] = await db
		.select()
		.from(apiClient)
		.where(eq(apiClient.id, id))
		.limit(1);
	return row ?? null;
}

/** 校验 client_id + client_secret：停用或软删一律不通过 */
export async function verifyClientCredentials(
	clientId: string,
	clientSecret: string,
): Promise<ApiClientRow | null> {
	if (!clientId || !clientSecret) return null;
	const [row] = await db
		.select()
		.from(apiClient)
		.where(
			and(
				eq(apiClient.clientId, clientId),
				eq(apiClient.isEnabled, true),
				isNull(apiClient.deletedAt),
			),
		)
		.limit(1);
	if (!row) return null;
	if (!secretMatches(row.clientSecret, clientSecret)) return null;
	return row;
}

/**
 * 刷新最近使用时间
 *
 * 高频调用不每请求写库：同一应用 60 秒内只落一次（内存节流，进程重启后重新计）。
 */
export async function touchLastUsedAt(id: string): Promise<void> {
	if (await lastUsedWriteCache.getItem(id)) return;
	await lastUsedWriteCache.setItem(id, Date.now(), {
		ttl: LAST_USED_WRITE_WINDOW_SECONDS,
	});
	await db
		.update(apiClient)
		.set({ lastUsedAt: new Date() })
		.where(eq(apiClient.id, id));
}

/**
 * 出站 webhook 签名密钥：取该应用的 client_secret
 *
 * 只过滤软删、不看启停：停用前已创建的在途单据仍需带签名回调，
 * 否则接收方无法校验来源（入站调用本身已由令牌鉴权拒绝）。
 */
export async function getSigningSecret(
	appId: string | null,
): Promise<string | null> {
	if (!appId) return null;
	const [row] = await db
		.select({ clientSecret: apiClient.clientSecret })
		.from(apiClient)
		.where(and(eq(apiClient.id, appId), isNull(apiClient.deletedAt)))
		.limit(1);
	return row?.clientSecret ?? null;
}
