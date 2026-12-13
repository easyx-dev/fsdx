/**
 * 客户端认证 Server Function：当前用户、登录、注册、找回密码、退出
 */
import { createServerFn } from "@tanstack/react-start";
import {
	deleteCookie,
	getCookie,
	getRequestHeader,
	setCookie,
} from "@tanstack/react-start/server";
import { z } from "zod";
import { COOKIE_NAMES } from "#/constants/cookie-names";
import { clientAuthGuard } from "#/middleware/client-auth";
import {
	clientLogin,
	clientRegister,
	getCurrentClient,
} from "#/services/client-auth/client-auth.server";
import { resetClientPasswordByEmail } from "#/services/client-user/client-user.server";
import { isCookieSecure } from "#/utils/cookie-secure";

/**
 * 获取当前客户端登录用户信息
 * 从请求 Cookie 中读取 CLIENT_TOKEN，解析 JWT 后查数据库（带内存缓存）返回用户信息
 * 返回 null 表示未登录或 token 无效
 */
export const getCurrentClientSFn = createServerFn({ method: "GET" }).handler(
	async () => {
		const token = getCookie(COOKIE_NAMES.CLIENT_TOKEN);
		return getCurrentClient(token);
	},
);

/**
 * 当前客户端用户的生效权限码（由角色并集计算）
 *
 * 门户用它决定是否展示需要能力授权的入口（设计器、配置类页面）；
 * 服务端 `clientPermGuard` 仍是唯一权威，前端判断只影响可见性。
 */
export const getPortalPermissionsSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.handler(async ({ context }) => context.rolePermissions);

/** 客户端退出登录：清除 CLIENT_TOKEN Cookie */
export const clientLogoutSFn = createServerFn({ method: "POST" }).handler(
	async () => {
		deleteCookie(COOKIE_NAMES.CLIENT_TOKEN, { path: "/" });
		return { success: true };
	},
);

/** 客户端登录入参 */
export const clientLoginSchema = z.object({
	username: z.string().min(1, "用户名不能为空").max(50),
	password: z.string().min(1, "密码不能为空").max(100),
});

/** 客户端登录：成功后写入 token Cookie */
export const clientLoginSFn = createServerFn({ method: "POST" })
	.validator(clientLoginSchema)
	.handler(async ({ data: { username, password } }) => {
		const result = await clientLogin(username, password);
		if (result.success && result.token) {
			setCookie(COOKIE_NAMES.CLIENT_TOKEN, result.token, {
				httpOnly: true,
				secure: isCookieSecure(),
				sameSite: "lax",
				path: "/",
				maxAge: 7 * 24 * 3600,
			});
		}
		return result;
	});

/** 客户端注册入参 */
export const registerSchema = z.object({
	username: z.string().min(1, "用户名不能为空").max(50),
	email: z.string().email("邮箱格式不正确"),
	password: z.string().min(6, "密码至少 6 位").max(100),
	captcha: z.string().length(6, "验证码为 6 位"),
});

/** 客户端注册：邮箱验证码校验通过后创建用户 */
export const clientRegisterSFn = createServerFn({ method: "POST" })
	.validator(registerSchema)
	.handler(async ({ data: { username, email, password, captcha } }) => {
		// 注册埋点由服务端上报（可信口径），设备/来源维度从请求头重建
		return clientRegister(username, email, password, captcha, {
			userAgent: getRequestHeader("user-agent"),
			referer: getRequestHeader("referer"),
		});
	});

/** 客户端找回密码入参 */
export const forgotPasswordSchema = z
	.object({
		email: z.string().email("邮箱格式不正确"),
		captcha: z.string().length(6, "验证码为 6 位"),
		password: z.string().min(6, "密码至少 6 位").max(100),
		confirmPassword: z.string().min(1, "请确认密码"),
	})
	.refine((d) => d.password === d.confirmPassword, {
		message: "两次输入的密码不一致",
		path: ["confirmPassword"],
	});

/** 客户端按邮箱验证码重置密码 */
export const resetClientPasswordSFn = createServerFn({ method: "POST" })
	.validator(forgotPasswordSchema)
	.handler(async ({ data: { email, captcha, password } }) => {
		return resetClientPasswordByEmail(email, captcha, password);
	});
