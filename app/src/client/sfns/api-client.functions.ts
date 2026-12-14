/**
 * 开放 API 接入应用管理 Server Functions
 *
 * 门户自助只建「用户令牌」应用（所有者 = 当前用户，登录即可，无权限码）；
 * 管理端只建「应用令牌」应用（app-only，等价系统管理员），需 api-client:manage。
 */

import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { clientAuthGuard } from "#/middleware/client-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	apiClientCreateSchema,
	apiClientIdSchema,
	apiClientUpdateSchema,
} from "#/services/api-client/api-client.schemas";
import {
	createApiClient,
	deleteApiClient,
	getApiClientById,
	listApiClients,
	rotateApiClientSecret,
	updateApiClient,
} from "#/services/api-client/api-client.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";

const MODULE = "api-client";

/** 审计：门户自助记 client，管理端记 admin */
function logCrudAction(
	operator: { id: string | null; username: string | null },
	action: string,
	target: { id?: string; name?: string },
	operatorType: "client" | "admin",
): void {
	logCrud(
		{ id: operator.id ?? "", username: operator.username ?? "" },
		MODULE,
		action,
		target,
		{ operatorType },
	);
}

/** 门户自助：确认为本人应用 */
async function assertOwned(
	id: string,
	userId: string,
): Promise<{ id: string; name: string; clientSecret: string }> {
	const row = await getApiClientById(id);
	if (!row || row.deletedAt || row.clientUserId !== userId) {
		throw new Error("无权限操作该应用");
	}
	return { id: row.id, name: row.name, clientSecret: row.clientSecret };
}

/** 我创建的接入应用（用户令牌） */
export const getMyApiClientListSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.handler(async ({ context }) =>
		listApiClients({ clientType: "user", ownerId: context.userId }),
	);

/** 新建用户令牌应用 */
export const createMyApiClientSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(apiClientCreateSchema)
	.handler(async ({ data, context }) => {
		const result = await createApiClient({
			name: data.name,
			description: data.description,
			clientType: "user",
			clientUserId: context.userId,
		});
		logCrudAction(
			{ id: context.userId, username: context.username },
			"create",
			{ id: result.id, name: data.name },
			"client",
		);
		return result;
	});

/** 更新本人的应用 */
export const updateMyApiClientSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(apiClientUpdateSchema)
	.handler(async ({ data, context }) => {
		const target = await assertOwned(data.id, context.userId);
		await updateApiClient(data);
		logCrudAction(
			{ id: context.userId, username: context.username },
			"update",
			target,
			"client",
		);
		return { ok: true };
	});

/** 轮换本人的密钥（新密钥只回显一次） */
export const rotateMyApiClientSecretSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(apiClientIdSchema)
	.handler(async ({ data, context }) => {
		const target = await assertOwned(data.id, context.userId);
		const result = await rotateApiClientSecret(data.id);
		if (!result) throw new Error("应用不存在");
		logCrudAction(
			{ id: context.userId, username: context.username },
			"rotate_secret",
			target,
			"client",
		);
		return result;
	});

/** 查看本人的密钥（手动触发读取，记审计） */
export const revealMyApiClientSecretSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(apiClientIdSchema)
	.handler(async ({ data, context }) => {
		const target = await assertOwned(data.id, context.userId);
		logCrudAction(
			{ id: context.userId, username: context.username },
			"reveal_secret",
			target,
			"client",
		);
		return { clientSecret: target.clientSecret };
	});

/** 停用并删除本人的应用 */
export const deleteMyApiClientSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(apiClientIdSchema)
	.handler(async ({ data, context }) => {
		const target = await assertOwned(data.id, context.userId);
		await deleteApiClient(data.id);
		logCrudAction(
			{ id: context.userId, username: context.username },
			"delete",
			target,
			"client",
		);
		return { ok: true };
	});

/** 全部应用令牌（管理端） */
export const getAppApiClientListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.API_CLIENT_MANAGE)])
	.handler(async () => listApiClients({ clientType: "application" }));

/** 新建应用令牌 */
export const createAppApiClientSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.API_CLIENT_MANAGE)])
	.validator(apiClientCreateSchema)
	.handler(async ({ data, context }) => {
		const result = await createApiClient({
			name: data.name,
			description: data.description,
			clientType: "application",
		});
		logCrudAction(
			{ id: context.user.id, username: context.user.username },
			"create",
			{ id: result.id, name: data.name },
			"admin",
		);
		return result;
	});

/** 更新应用令牌 */
export const updateAppApiClientSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.API_CLIENT_MANAGE)])
	.validator(apiClientUpdateSchema)
	.handler(async ({ data, context }) => {
		const row = await getApiClientById(data.id);
		if (!row || row.deletedAt) throw new Error("应用不存在");
		await updateApiClient(data);
		logCrudAction(
			{ id: context.user.id, username: context.user.username },
			"update",
			{ id: row.id, name: row.name },
			"admin",
		);
		return { ok: true };
	});

/** 轮换应用令牌密钥（新密钥只回显一次） */
export const rotateAppApiClientSecretSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.API_CLIENT_MANAGE)])
	.validator(apiClientIdSchema)
	.handler(async ({ data, context }) => {
		const result = await rotateApiClientSecret(data.id);
		if (!result) throw new Error("应用不存在");
		logCrudAction(
			{ id: context.user.id, username: context.user.username },
			"rotate_secret",
			{ id: data.id },
			"admin",
		);
		return result;
	});

/** 查看应用令牌的密钥（手动触发读取，记审计） */
export const revealAppApiClientSecretSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.API_CLIENT_MANAGE)])
	.validator(apiClientIdSchema)
	.handler(async ({ data, context }) => {
		const row = await getApiClientById(data.id);
		if (!row || row.deletedAt) throw new Error("应用不存在");
		logCrudAction(
			{ id: context.user.id, username: context.user.username },
			"reveal_secret",
			{ id: row.id, name: row.name },
			"admin",
		);
		return { clientSecret: row.clientSecret };
	});

/** 停用并删除应用令牌 */
export const deleteAppApiClientSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.API_CLIENT_MANAGE)])
	.validator(apiClientIdSchema)
	.handler(async ({ data, context }) => {
		const row = await getApiClientById(data.id);
		if (!row || row.deletedAt) throw new Error("应用不存在");
		await deleteApiClient(data.id);
		logCrudAction(
			{ id: context.user.id, username: context.user.username },
			"delete",
			{ id: row.id, name: row.name },
			"admin",
		);
		return { ok: true };
	});
