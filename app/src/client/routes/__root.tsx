/**
 * 根路由：按路径前缀分离管理端与员工门户两个客户端渲染外壳
 *
 * 业务线没有前台 SSR 站点，`/` 不再有页面；`/admin` 与 `/portal` 之外只剩 Server Route
 * （文件下载、健康检查、开放 API 等）与门户登录相关外壳。
 */

import { TanStackDevtools } from "@tanstack/react-devtools";
import { createRootRoute, useLocation } from "@tanstack/react-router";
import { TanStackRouterDevtoolsPanel } from "@tanstack/react-router-devtools";
import { Fragment, useEffect } from "react";
import {
	AdminRootDocument,
	PortalRootDocument,
} from "#/client/components/Document";
import { SfnErrorDialogHost } from "#/client/components/SfnErrorDialog";
import { getVisibleConfigsSFn } from "#/client/sfns/config.functions";
import { stripSfnErrorMeta } from "#/utils/error-utils";
import { installSfnErrorFallback } from "#/utils/sfn-error";

export const Route = createRootRoute({
	head: () => {
		return {
			meta: [
				{ charSet: "utf-8" },
				{
					name: "viewport",
					content: "width=device-width, initial-scale=1",
				},
			],
		};
	},
	async loader() {
		// 管理端与员工门户均为中文 SPA，不注入 UI 翻译与 locale
		const systemConfig = await getVisibleConfigsSFn();
		return { systemConfig };
	},
	shellComponent: RootDocument,
	errorComponent: RootError,
});

function RootError({ error }: { error: unknown }) {
	const msg =
		error instanceof Error
			? stripSfnErrorMeta(error.message)
			: "页面加载失败，请刷新重试";
	return (
		<html lang="zh-CN">
			<body className="font-sans antialiased flex min-h-screen flex-col items-center justify-center bg-background">
				<div className="text-center space-y-3 px-4">
					<p className="text-lg font-semibold text-foreground">页面加载失败</p>
					<p className="text-sm text-muted-foreground">{msg}</p>
				</div>
			</body>
		</html>
	);
}

function RootDocument({ children }: { children: React.ReactNode }) {
	const pathname = useLocation().pathname;
	const data = Route.useLoaderData();

	// 全局兜底：未被任何调用点处理的 SFn 错误统一友好提示（仅客户端生效）
	useEffect(installSfnErrorFallback, []);

	const isAdmin = pathname.startsWith("/admin");
	return (
		<Fragment>
			{isAdmin ? (
				<AdminRootDocument siteName={data.systemConfig?.site_name}>
					{children}
				</AdminRootDocument>
			) : (
				<PortalRootDocument siteName={data.systemConfig?.site_name}>
					{children}
				</PortalRootDocument>
			)}
			<TanStackDevtools
				config={{ position: "bottom-right" }}
				plugins={[
					{
						name: "Tanstack Router",
						render: <TanStackRouterDevtoolsPanel />,
					},
				]}
			/>
			{/* SFn 错误详情弹窗宿主（覆盖管理端与门户，独立于 toast 生命周期） */}
			<SfnErrorDialogHost />
		</Fragment>
	);
}
