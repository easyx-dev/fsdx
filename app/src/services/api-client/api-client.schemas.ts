/**
 * 接入应用管理（SFn 入参）的 zod schema：单一来源
 *
 * 令牌类型不由调用方指定——门户自助只建用户令牌、管理端只建应用令牌，由对应 SFn 决定。
 */

import { z } from "zod";

/** 新建接入应用 */
export const apiClientCreateSchema = z.object({
	name: z.string().min(1).max(100),
	description: z.string().max(500).optional(),
});

/** 更新接入应用 */
export const apiClientUpdateSchema = z.object({
	id: z.uuid("应用 id 不合法"),
	name: z.string().min(1).max(100).optional(),
	description: z.string().max(500).nullable().optional(),
	isEnabled: z.boolean().optional(),
});

/** 应用 id（轮换密钥 / 停用删除） */
export const apiClientIdSchema = z.object({
	id: z.uuid("应用 id 不合法"),
});
