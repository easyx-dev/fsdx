/**
 * 员工门户受保护布局：beforeLoad 校验客户端登录态
 * 未登录统一跳前台登录页（/login），登录后回跳门户
 */
import { createFileRoute, redirect } from "@tanstack/react-router";
import { getCurrentClientSFn } from "#/client/sfns/client-auth.functions";

export const Route = createFileRoute("/portal/_portal")({
	ssr: false,
	beforeLoad: async () => {
		const user = await getCurrentClientSFn();
		if (!user) {
			throw redirect({ to: "/portal/login", search: { redirect: "/portal" } });
		}
		return { user };
	},
});
