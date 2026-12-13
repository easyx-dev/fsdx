/**
 * 前台公共 Header（SSR 端 shadcn/ui，移动优先）
 * 集成国际化：语言切换在登录态收进用户菜单，中文作为翻译 key
 * 导航紧贴 Logo 左对齐（登录后追加「工作台」）；右侧账号操作区与员工门户共用 HeaderActions
 */

import { Button } from "@fsdx/ui-ssr/ui";
import { Link } from "@tanstack/react-router";
import { Bell, LayoutDashboard, LogOut, Menu, User, X } from "lucide-react";
import { useState } from "react";
import { useGlobalStore, useTranslation } from "#/client/components/providers";
import {
	ClientLogo,
	HeaderActions,
	useClientAuth,
} from "#/client/components/site";
import { track } from "#/client/track/track";
import { TRACK_SOURCES, TRACK_TARGETS } from "#/client/track/track.constants";
import { trackClick } from "#/client/track/track.taxonomy";
import { LOCALE_COOKIE, type Locale } from "#/i18n/i18n.types";

/** 导航项：一律不换行 */
const NAV_LINK_CLASS =
	"inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium text-foreground-secondary transition-colors hover:bg-accent hover:text-foreground";

/** 移动端菜单条目 */
const MOBILE_ITEM_CLASS =
	"flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium whitespace-nowrap text-foreground-secondary transition-colors hover:bg-accent hover:text-foreground";

export function Header() {
	const [mobileOpen, setMobileOpen] = useState(false);
	const { t, locale } = useTranslation();
	const { user, logout, isLoading } = useClientAuth();
	const { systemConfig } = useGlobalStore();
	const siteName = systemConfig?.site_name || "FSDX";

	const NAV_LINKS = [
		{ to: "/", label: t("首页") },
		{ to: "/news", label: t("新闻") },
		{ to: "/about", label: t("关于") },
		{ to: "/demo/error-handling", label: t("示例") },
	] as const;

	const handleLogout = async () => {
		track("Logout", {});
		await logout();
		setMobileOpen(false);
	};

	/** 切换语言：写入 cookie 后整页重载以应用新词典 */
	const setLocale = async (next: Locale) => {
		if (next === locale) return;
		trackClick({
			target: TRACK_TARGETS.languageToggle,
			source: TRACK_SOURCES.header,
		});
		await cookieStore.set(LOCALE_COOKIE, next);
		window.location.reload();
	};

	return (
		<header
			data-testid="site-header"
			className="sticky top-0 z-50 border-b border-border bg-background/80 backdrop-blur-lg"
		>
			<nav className="mx-auto flex h-14 max-w-6xl items-center gap-2 px-4">
				{/* Logo */}
				<Link
					to="/"
					className="mr-1.5 flex shrink-0 items-center gap-2.5 no-underline"
				>
					<ClientLogo height={30} />
					<span className="truncate text-base font-semibold tracking-tight text-foreground">
						{siteName}
					</span>
				</Link>

				{/* 桌面端导航：紧贴 Logo 左对齐 */}
				<div className="hidden min-w-0 flex-1 items-center gap-0.5 md:flex">
					{NAV_LINKS.map((link) => (
						<Link
							key={link.to}
							to={link.to}
							className={NAV_LINK_CLASS}
							activeProps={{ className: "bg-accent text-foreground" }}
							onClick={() =>
								trackClick({
									target: TRACK_TARGETS.navLink,
									source: TRACK_SOURCES.header,
									// 用路由路径而非已翻译文案：同一导航项在中英环境下是同一个值
									label: link.to,
								})
							}
						>
							{link.label}
						</Link>
					))}
					{!isLoading && user && (
						<Link
							to="/portal"
							className={NAV_LINK_CLASS}
							onClick={() =>
								trackClick({
									target: TRACK_TARGETS.portalEntry,
									source: TRACK_SOURCES.header,
								})
							}
						>
							{t("工作台")}
						</Link>
					)}
				</div>

				{/* 右侧操作区：账号 / 消息 / 语言 / 主题（组件与员工门户共用） */}
				<div className="ml-auto flex shrink-0 items-center gap-1">
					<HeaderActions
						hideOnMobile
						t={(key) => t(key)}
						locale={locale}
						onSelectLocale={setLocale}
					/>

					{/* 移动端菜单按钮 */}
					<Button
						variant="ghost"
						size="icon"
						className="md:hidden"
						onClick={() => {
							setMobileOpen(!mobileOpen);
							trackClick({
								target: TRACK_TARGETS.mobileMenu,
								source: TRACK_SOURCES.header,
							});
						}}
						aria-label={t("切换菜单")}
					>
						{mobileOpen ? <X /> : <Menu />}
					</Button>
				</div>
			</nav>

			{/* 移动端下拉菜单 */}
			{mobileOpen && (
				<div className="border-t border-border md:hidden">
					<div className="mx-auto max-w-6xl px-4 pb-4 pt-2">
						{NAV_LINKS.map((link) => (
							<Link
								key={link.to}
								to={link.to}
								className={MOBILE_ITEM_CLASS}
								activeProps={{ className: "bg-accent text-foreground" }}
								onClick={() => {
									setMobileOpen(false);
									trackClick({
										target: TRACK_TARGETS.navLink,
										source: TRACK_SOURCES.mobileMenu,
										label: link.to,
									});
								}}
							>
								{link.label}
							</Link>
						))}
						<div className="mt-2 border-t border-border pt-2">
							{user ? (
								<>
									<div
										className="flex items-center gap-2 px-3 py-2 text-sm text-foreground-secondary"
										title={user.username}
									>
										<User className="h-4 w-4 shrink-0" />
										<span className="truncate">{user.username}</span>
									</div>
									<Link
										to="/messages"
										className={MOBILE_ITEM_CLASS}
										onClick={() => {
											setMobileOpen(false);
											trackClick({
												target: TRACK_TARGETS.messageCenter,
												source: TRACK_SOURCES.mobileMenu,
											});
										}}
									>
										<Bell className="h-4 w-4 shrink-0" />
										{t("消息中心")}
									</Link>
									<Link
										to="/portal"
										className={MOBILE_ITEM_CLASS}
										onClick={() => {
											setMobileOpen(false);
											trackClick({
												target: TRACK_TARGETS.portalEntry,
												source: TRACK_SOURCES.mobileMenu,
											});
										}}
									>
										<LayoutDashboard className="h-4 w-4 shrink-0" />
										{t("工作台")}
									</Link>
									<button
										type="button"
										className={MOBILE_ITEM_CLASS}
										onClick={handleLogout}
									>
										<LogOut className="h-4 w-4 shrink-0" />
										{t("退出登录")}
									</button>
								</>
							) : (
								<Link
									to="/login"
									className={MOBILE_ITEM_CLASS}
									onClick={() => {
										setMobileOpen(false);
										trackClick({
											target: TRACK_TARGETS.loginEntry,
											source: TRACK_SOURCES.mobileMenu,
										});
									}}
								>
									<User className="h-4 w-4 shrink-0" />
									{t("登录")}
								</Link>
							)}
						</div>
					</div>
				</div>
			)}
		</header>
	);
}
