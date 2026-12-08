/**
 * 客户端用户共享 Server Function：跨路由复用的只读能力
 *
 * 写操作（增删改 / 重置密码）留在路由 `-mods/clients.functions.ts`，那里自带各路由的审计口径；
 * 本文件只放「多个管理页都要用」的读取能力。
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminAuthGuard } from "#/middleware/admin-auth";
import {
	ADMIN_PERMISSIONS,
	hasAllAdminPermissions,
} from "#/permissions/admin-permissions";
import {
	type ClientUserBrief,
	getClientUserBriefs,
} from "#/services/client-user/client-user.server";

/** 批量解析入参：一页表格的用户 id 量级，上限防止被当成全表遍历接口 */
export const clientUserBriefsSchema = z.object({
	// 必须是 uuid：列类型为 uuid，一个非法值会让 Postgres 报错进而整批解析失败
	ids: z.array(z.string().uuid()).max(100),
});

/**
 * 批量解析客户端用户资料（key = id）
 *
 * 为什么不用 `adminPermGuard(CLIENT_VIEW)`：调用方是埋点查询、审计日志这类「只读数据页」，
 * 有查看日志的权限不等于有查看客户端用户的权限。此处只要求登录，无 `CLIENT_VIEW` 时
 * 返回空对象——前端单元格回退成短 id，不报 403，也不弹权限提示。
 */
export const getClientUserBriefsSFn = createServerFn({ method: "POST" })
	.middleware([adminAuthGuard])
	.validator(clientUserBriefsSchema)
	.handler(
		async ({ data, context }): Promise<Record<string, ClientUserBrief>> => {
			const canViewContact = hasAllAdminPermissions(context.rolePermissions, [
				ADMIN_PERMISSIONS.CLIENT_VIEW,
			]);
			if (!canViewContact) return {};
			return getClientUserBriefs(data.ids, { revealContact: true });
		},
	);
