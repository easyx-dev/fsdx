/**
 * JWT 模块（shared-services）：签发和校验 access token
 * createJwt 工厂注入密钥与日志实例；jwt 单例读取环境变量 JWT_SECRET
 * Cookie 名称约定由宿主应用持有（见 app/src/constants/cookie-names.ts）
 */
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { type Logger, logger } from "#/shared-services/logger";

/** JWT 载荷 schema：签名通过后仍需校验结构，避免断言放开 userType */
export const jwtPayloadSchema = z.object({
	userId: z.string().min(1),
	username: z.string().min(1),
	/** admin 或 client */
	userType: z.enum(["admin", "client"]),
});

/** JWT 载荷 */
export type JwtPayload = z.infer<typeof jwtPayloadSchema>;

/**
 * 开放 API 令牌的 audience：与站内会话 token 隔离，会话 token 无法冒充 API 令牌
 * （两者共用 JWT_SECRET，靠 aud 区分用途）
 */
export const API_TOKEN_AUDIENCE = "fsdx-api";

/** 开放 API 令牌有效期：2 小时，到期用 client_id/client_secret 重新换取 */
export const API_TOKEN_TTL_SECONDS = 7200;

/** 开放 API 令牌有效期字符串（jose 入参） */
const API_TOKEN_EXPIRES = "2h";

/**
 * 开放 API 令牌载荷
 * clientType 取值与 db/schema/api-client.ts 的 ClientType 一致（user / application）
 */
export const apiTokenPayloadSchema = z.object({
	aud: z.literal(API_TOKEN_AUDIENCE),
	/** 发放令牌的接入应用 id（api_client.id） */
	appId: z.string().min(1),
	clientType: z.enum(["user", "application"]),
	/** 用户令牌携带的身份；应用令牌不带任何用户 */
	userId: z.string().min(1).optional(),
	username: z.string().min(1).optional(),
});

/** 开放 API 令牌载荷 */
export type ApiTokenPayload = z.infer<typeof apiTokenPayloadSchema>;

/** Access Token 有效期：7 天 */
const ACCESS_TOKEN_EXPIRES = "7d";

/** JWT 签发/校验模块 */
export interface JwtModule {
	/** 签发 JWT Token */
	signToken(payload: JwtPayload): Promise<string>;
	/** 校验 JWT Token，无效返回 null */
	verifyToken(token: string): Promise<JwtPayload | null>;
	/** 签发开放 API 令牌（aud 固定，附应用与令牌类型） */
	signApiToken(payload: Omit<ApiTokenPayload, "aud">): Promise<string>;
	/** 校验开放 API 令牌：aud / 结构不符一律返回 null */
	verifyApiToken(token: string): Promise<ApiTokenPayload | null>;
}

/**
 * 创建 JWT 签发/校验模块
 * @param opts.secret JWT 密钥
 * @param opts.logger 日志实例
 */
export function createJwt(opts: { secret: string; logger: Logger }): JwtModule {
	const key = new TextEncoder().encode(opts.secret);

	return {
		async signToken(payload: JwtPayload): Promise<string> {
			// 运行时校验密钥，保证 fail-fast 且不阻断模块加载
			if (!opts.secret) {
				throw new Error("环境变量 JWT_SECRET 未配置，无法签发 JWT Token");
			}
			return new SignJWT({ ...payload })
				.setProtectedHeader({ alg: "HS256" })
				.setIssuedAt()
				.setExpirationTime(ACCESS_TOKEN_EXPIRES)
				.sign(key);
		},
		async verifyToken(token: string): Promise<JwtPayload | null> {
			// 密钥缺失时 jose 会因零长度密钥直接抛错，这里显式短路：否则「配置缺失」会伪装成
			// 「令牌无效」——只表现为所有人 401，排查成本高（启动期另有 fail-fast 断言）
			if (!opts.secret) {
				opts.logger.error("环境变量 JWT_SECRET 未配置，JWT 校验一律失败");
				return null;
			}
			try {
				const { payload } = await jwtVerify(token, key);
				const parsed = jwtPayloadSchema.safeParse(payload);
				if (!parsed.success) {
					// 签名有效但载荷结构非法（如 userType 被篡改），按无效 token 处理
					opts.logger.debug(
						{ issues: parsed.error.issues.length },
						"JWT 载荷结构非法",
					);
					return null;
				}
				return parsed.data;
			} catch (err) {
				opts.logger.debug({ error: (err as Error).message }, "JWT 校验失败");
				return null;
			}
		},
		async signApiToken(payload: Omit<ApiTokenPayload, "aud">): Promise<string> {
			if (!opts.secret) {
				throw new Error("环境变量 JWT_SECRET 未配置，无法签发 JWT Token");
			}
			return new SignJWT({ ...payload })
				.setProtectedHeader({ alg: "HS256" })
				.setAudience(API_TOKEN_AUDIENCE)
				.setIssuedAt()
				.setExpirationTime(API_TOKEN_EXPIRES)
				.sign(key);
		},
		async verifyApiToken(token: string): Promise<ApiTokenPayload | null> {
			// 同 verifyToken：密钥缺失属配置问题，不与「令牌非法」混为一谈
			if (!opts.secret) {
				opts.logger.error("环境变量 JWT_SECRET 未配置，API 令牌校验一律失败");
				return null;
			}
			try {
				const { payload } = await jwtVerify(token, key, {
					audience: API_TOKEN_AUDIENCE,
				});
				const parsed = apiTokenPayloadSchema.safeParse(payload);
				if (!parsed.success) {
					opts.logger.debug(
						{ issues: parsed.error.issues.length },
						"API 令牌载荷结构非法",
					);
					return null;
				}
				return parsed.data;
			} catch (err) {
				opts.logger.debug(
					{ error: (err as Error).message },
					"API 令牌校验失败",
				);
				return null;
			}
		},
	};
}

/** 应用级 JWT 模块：密钥从环境变量 JWT_SECRET 读取 */
export const jwt: JwtModule = createJwt({
	secret: process.env.JWT_SECRET || "",
	logger,
});
