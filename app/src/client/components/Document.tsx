/**
 * 根路由 Document 外壳：管理端与员工门户两个客户端渲染外壳
 *
 * 业务线不再有前台 SSR 站点，故只保留 Admin / Portal 两个外壳；两者都由
 * ClientOnly 在浏览器挂载内容树，服务端只输出 <html>/<head> 壳。
 */

import type { ThemePreset } from "@fsdx/ui-ssr/theme";
import { ClientOnly, HeadContent, Scripts } from "@tanstack/react-router";
import faviconUrl from "#/client/assets/favicon.svg?url";
import adminFaviconUrl from "#/client/assets/favicon-admin.svg?url";
import adminGlobalCss from "#/client/styles/admin.global.css?url";
import portalGlobalCss from "#/client/styles/ssr.global.css?inline";
import { ADMIN_THEME, CLIENT_THEME } from "#/client/theme/themes";
import { AdminProvider } from "./admin/AdminProvider";
import { PortalProvider } from "./portal";

// 内联层声明锁定级联层顺序：若全局 CSS <link> 加载失败（混合/陈旧部署 404），antd 运行时注入的
// @layer antd 会成为首层而落到 preflight 之下、全部样式被重置覆盖；声明顺序须与 global.css 顶部一致。
const LAYER_ORDER_STYLE =
	"@layer properties, theme, base, antd, components, utilities;";

// 门户与其它 SPA 外壳切换文档时会重建 <head>，重建后的层声明被追加到 antd 运行时样式之后——
// 此时 @layer antd 先注册，反被 base/utilities 压过（门户菜单内边距等丢失）。
// 故在客户端启动即固定注入一份层声明到 head 首位，React 不接管该节点，文档切换不再影响层顺序。
if (
	typeof document !== "undefined" &&
	!document.querySelector("style[data-layer-order]")
) {
	const layerOrderStyle = document.createElement("style");
	layerOrderStyle.setAttribute("data-layer-order", "");
	layerOrderStyle.textContent = LAYER_ORDER_STYLE;
	document.head.prepend(layerOrderStyle);
}

/**
 * 生成主题 init 脚本：storageKey 与 dataTheme 均从 themes.ts 注册表推导，
 * 避免脚本与注册表手工双写导致首帧主题静默失效。
 */
function buildThemeInitScript(preset: ThemePreset): string {
	return `(function(){try{var m=localStorage.getItem('${preset.storageKey}')||'auto';m=(m==='light'||m==='dark'||m==='auto')?m:'auto';var d=m==='auto'?window.matchMedia('(prefers-color-scheme: dark)').matches:m==='dark';var r=document.documentElement;r.setAttribute('data-theme',d?'${preset.dark.dataTheme}':'${preset.light.dataTheme}');r.style.colorScheme=d?'dark':'light'}catch(e){}})();`;
}

const ADMIN_THEME_INIT_SCRIPT = buildThemeInitScript(ADMIN_THEME);
const CLIENT_THEME_INIT_SCRIPT = buildThemeInitScript(CLIENT_THEME);

/** Admin 路由：客户端渲染，集成主题管理与 antd ConfigProvider */
export function AdminRootDocument({
	children,
	siteName = "FSDX",
}: {
	children: React.ReactNode;
	siteName?: string;
}) {
	return (
		<html lang="zh-CN" suppressHydrationWarning>
			<head>
				<script dangerouslySetInnerHTML={{ __html: ADMIN_THEME_INIT_SCRIPT }} />
				<style dangerouslySetInnerHTML={{ __html: LAYER_ORDER_STYLE }} />
				<title>{`${siteName} 管理后台`}</title>
				<HeadContent />
				<link rel="stylesheet" href={adminGlobalCss} />
				<link rel="icon" type="image/svg+xml" href={adminFaviconUrl} />
				<meta name="theme-color" content="#ffffff" />
			</head>
			<body className="font-sans antialiased">
				<ClientOnly>
					<AdminProvider>{children}</AdminProvider>
				</ClientOnly>
				<Scripts />
			</body>
		</html>
	);
}

/**
 * 员工门户路由：客户端渲染（SPA）
 *
 * 样式以 ?inline 内联而非 <link>：SPA 内路由跳转可能替换文档外壳，<link> 形式需重新发起
 * 网络请求（期间样式空白，且请求失败即整页失样式）。
 */
export function PortalRootDocument({
	children,
	siteName = "FSDX",
}: {
	children: React.ReactNode;
	siteName?: string;
}) {
	return (
		<html lang="zh-CN" suppressHydrationWarning>
			<head>
				<script
					dangerouslySetInnerHTML={{ __html: CLIENT_THEME_INIT_SCRIPT }}
				/>
				<style dangerouslySetInnerHTML={{ __html: LAYER_ORDER_STYLE }} />
				<style dangerouslySetInnerHTML={{ __html: portalGlobalCss }} />
				<title>{`${siteName} 工作台`}</title>
				<HeadContent />
				<link rel="icon" type="image/svg+xml" href={faviconUrl} />
				<meta name="theme-color" content="#ffffff" />
			</head>
			<body className="bg-background font-sans text-foreground antialiased">
				<ClientOnly>
					<PortalProvider siteName={siteName}>{children}</PortalProvider>
				</ClientOnly>
				<Scripts />
			</body>
		</html>
	);
}
