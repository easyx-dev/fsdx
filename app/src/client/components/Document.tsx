/**
 * 根路由 Document 外壳：分离 Admin（客户端渲染）与前台（SSR + 国际化）
 */

import type { ThemePreset } from "@fsdx/ui-ssr/theme";
import { ClientOnly, HeadContent, Scripts } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import { Toaster, toast } from "sonner";
import faviconUrl from "#/client/assets/favicon.svg?url";
import adminFaviconUrl from "#/client/assets/favicon-admin.svg?url";
import faviconDarkUrl from "#/client/assets/favicon-dark.svg?url";
import { useGlobalStore } from "#/client/components/providers";
import { SfnErrorNotice } from "#/client/components/SfnErrorNotice";
import { Footer, Header, useClientAuth } from "#/client/components/site";
import adminGlobalCss from "#/client/styles/admin.global.css?url";
import ssrGlobalCss from "#/client/styles/ssr.global.css?inline";
import { ADMIN_THEME, CLIENT_THEME } from "#/client/theme/themes";
import {
	startRouteTracking,
	stopRouteTracking,
	init as trackInit,
} from "#/client/track/track";
import { parseCustomHeadConfig } from "#/utils/custom-head";
import { registerSfnNotifier } from "#/utils/sfn-error";
import { AdminProvider } from "./admin/AdminProvider";
import { PortalProvider } from "./portal";

// 内联层声明锁定级联层顺序：若全局 CSS <link> 加载失败（混合/陈旧部署 404），antd 运行时注入的
// @layer antd 会成为首层而落到 preflight 之下、全部样式被重置覆盖；声明顺序须与 global.css 顶部一致。
const LAYER_ORDER_STYLE =
	"@layer properties, theme, base, antd, components, utilities;";

// 前台 SSR 与门户 SPA 是两个文档外壳，客户端跳转会重建 <head>，重建后的层声明被追加到
// antd 运行时样式之后——此时 @layer antd 先注册，反被 base/utilities 压过（门户菜单内边距等丢失）。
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

interface SSRRootDocumentProps {
	children: React.ReactNode;
}

/** 前台路由：SSR 渲染 + 国际化 Provider */
export function SSRRootDocument({ children }: SSRRootDocumentProps) {
	const { locale, systemConfig } = useGlobalStore();
	const siteName = systemConfig?.site_name || "FSDX";
	const { isLoading } = useClientAuth();
	const trackInitialized = useRef(false);

	// 注册前台错误提示器（sonner toast）：正面可读消息 + 可展开诊断详情
	useEffect(
		() =>
			registerSfnNotifier((info) =>
				toast.error(<SfnErrorNotice info={info} />, { duration: 8000 }),
			),
		[],
	);

	// 自定义 head 配置：解析系统配置 JSON，按结构注入 meta/links/scripts/styles
	const customHead = useMemo(
		() => parseCustomHeadConfig(systemConfig?.custom_head_config),
		[systemConfig?.custom_head_config],
	);

	// 登录状态就绪后初始化追踪 SDK（仅一次）；事件身份由服务端按会话 Cookie 解析，不再同步到客户端
	useEffect(() => {
		if (isLoading || trackInitialized.current) return;
		trackInitialized.current = true;

		trackInit({ autoPageView: true });
		startRouteTracking();

		return () => {
			stopRouteTracking();
		};
	}, [isLoading]);

	return (
		<html lang={locale} suppressHydrationWarning>
			<head>
				<script
					dangerouslySetInnerHTML={{ __html: CLIENT_THEME_INIT_SCRIPT }}
				/>
				<style dangerouslySetInnerHTML={{ __html: LAYER_ORDER_STYLE }} />
				<style dangerouslySetInnerHTML={{ __html: ssrGlobalCss }} />
				<link
					rel="icon"
					type="image/svg+xml"
					href={faviconUrl}
					media="(prefers-color-scheme: light)"
				/>
				<link
					rel="icon"
					type="image/svg+xml"
					href={faviconDarkUrl}
					media="(prefers-color-scheme: dark)"
				/>
				<link rel="manifest" href="/manifest.json" />
				<meta name="theme-color" content="#ffffff" />
				<title>{siteName}</title>
				{systemConfig?.description && (
					<meta name="description" content={systemConfig.description} />
				)}
				{systemConfig?.keywords && (
					<meta name="keywords" content={systemConfig.keywords} />
				)}
				{customHead?.meta?.map((m, i) => (
					<meta key={i} {...m} />
				))}
				{customHead?.links?.map((l, i) => (
					<link key={i} {...l} />
				))}
				{customHead?.scripts?.map((s, i) => (
					<script key={i} {...s} />
				))}
				{customHead?.styles?.map((s, i) => (
					<style key={i} {...s} />
				))}
				<HeadContent />
			</head>
			<body className="font-sans antialiased flex min-h-screen flex-col">
				<Header />
				<div className="flex-1">{children}</div>
				<Toaster position="top-center" richColors />
				<Footer />
				<Scripts />
			</body>
		</html>
	);
}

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
 * 员工门户路由：客户端渲染（SPA）+ 复用前台主题与客户端认证
 *
 * 与管理端同构：SSR 只输出 <html>/<head> 壳，内容树由 ClientOnly 在浏览器挂载；
 * 样式复用前台入口（ssr.global.css），与前台文档一致以 ?inline 内联——门户经客户端路由跳转
 * 进入时文档组件会被替换，<link> 形式需重新发起网络请求（期间样式空白，且请求失败即整页失样式）。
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
				<style dangerouslySetInnerHTML={{ __html: ssrGlobalCss }} />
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
