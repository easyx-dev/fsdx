/**
 * 客户端认证模块共享类型定义
 */

/** 客户端用户信息类型 */
export interface ClientUser {
	id: string;
	username: string;
	email: string;
	avatar?: string | null;
	isRoot: false;
	userType: "client";
}

/** 客户端登录结果 */
export interface ClientLoginResult {
	success: boolean;
	message?: string;
	user?: { id: string; username: string; email: string };
	token?: string;
}

/** 客户端注册结果 */
export interface ClientRegisterResult {
	success: boolean;
	message: string;
}

/**
 * 注册请求的客户端维度信息
 *
 * 由 SFn 层从请求头取值后传入：注册埋点改由服务端上报（可信口径），
 * 服务端不再有浏览器上下文，设备/来源维度只能从 User-Agent、Referer 头重建，
 * 否则事件分析的四张用户属性/来源卡片会全部落到「未知」。
 */
export interface ClientRequestMeta {
	/** 请求的 User-Agent 头 */
	userAgent?: string;
	/** 请求的 Referer 头（注册页 URL，作为来源地址维度） */
	referer?: string;
}
