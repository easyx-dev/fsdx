/**
 * 员工门户（/portal）：客户端渲染的 SPA 根
 *
 * 与管理端 /admin 同构：ssr: false 让服务端只输出文档壳，
 * 内容树由 PortalRootDocument 的 ClientOnly 在浏览器挂载。
 */
import { createFileRoute, Outlet } from "@tanstack/react-router";

export const Route = createFileRoute("/portal")({
	ssr: false,
	component: PortalShell,
});

function PortalShell() {
	return <Outlet />;
}
