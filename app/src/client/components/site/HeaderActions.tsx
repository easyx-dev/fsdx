/**
 * 站点账号操作区（消息入口 + 用户菜单）：前台 Header 与员工门户共用
 * 登录态把账号 / 语言 / 主题 / 退出聚合进用户菜单；未登录或移动端（无菜单可收纳）保留独立的语言与主题按钮
 */

import { type ThemeMode, ThemeToggle, useThemeMode } from "@fsdx/ui-ssr/theme";
import {
	Button,
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@fsdx/ui-ssr/ui";
import { ClientOnly, Link } from "@tanstack/react-router";
import { Bell, Check, ChevronDown, LogOut, User } from "lucide-react";
import type { ReactNode } from "react";
import { useClientAuth } from "#/client/components/site";
import { CLIENT_THEME } from "#/client/theme/themes";
import { track } from "#/client/track/track";
import { TRACK_SOURCES, TRACK_TARGETS } from "#/client/track/track.constants";
import { trackClick } from "#/client/track/track.taxonomy";
import type { Locale } from "#/i18n/i18n.types";

/** 图标操作项（消息入口）：与用户菜单触发器等高 */
const ICON_LINK_CLASS =
	"inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-foreground-secondary transition-colors hover:bg-accent hover:text-foreground";

/** 语言项名称按原语言显示，不随当前语言翻译 */
const LOCALE_OPTIONS: { value: Locale; label: string }[] = [
	{ value: "zh", label: "中文" },
	{ value: "en", label: "English" },
];

/** 用户菜单附加项（如门户的「返回前台」），渲染在退出登录之前 */
export interface HeaderActionExtraItem {
	key: string;
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
}

export interface HeaderActionsProps {
	/** 翻译函数；门户未接 i18n，默认原样返回中文 key */
	t?: (key: string) => string;
	/** 当前语言；与 onSelectLocale 同时提供才渲染语言切换 */
	locale?: Locale;
	/** 选择语言（写 cookie 与重载由调用方负责） */
	onSelectLocale?: (next: Locale) => void;
	/** 移动端隐藏（前台由汉堡菜单承载；门户无汉堡菜单，始终显示） */
	hideOnMobile?: boolean;
	/** 用户菜单附加项 */
	extraItems?: HeaderActionExtraItem[];
	/** 退出登录完成后的回调（门户回登录页） */
	onLoggedOut?: () => void;
}

export function HeaderActions({
	t,
	locale,
	onSelectLocale,
	hideOnMobile = false,
	extraItems = [],
	onLoggedOut,
}: HeaderActionsProps) {
	const tr = t ?? ((key: string) => key);
	const { user, logout, isLoading } = useClientAuth();
	const { mode: themeMode, setMode: setThemeMode } = useThemeMode(CLIENT_THEME);
	const showLanguage = Boolean(locale && onSelectLocale);

	const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
		{ value: "light", label: tr("亮色") },
		{ value: "dark", label: tr("暗色") },
		{ value: "auto", label: tr("跟随系统") },
	];

	const handleLogout = async () => {
		track("Logout", {});
		await logout();
		onLoggedOut?.();
	};

	/** 桌面端隐藏由外层断点控制；未登录时登录入口与占位块同样只出现在桌面 */
	const desktopOnly = hideOnMobile ? "hidden md:block" : undefined;

	return (
		<div
			className={
				hideOnMobile
					? "hidden items-center gap-1 md:flex"
					: "flex items-center gap-1"
			}
		>
			{/* 加载态占位，避免「登录」闪现后跳成用户菜单 */}
			{isLoading ? (
				<span
					aria-hidden
					className={`h-8 w-24 animate-pulse rounded-md bg-accent ${desktopOnly ?? ""}`}
				/>
			) : (
				!user && (
					<Link
						to="/login"
						className={desktopOnly}
						onClick={() =>
							trackClick({
								target: TRACK_TARGETS.loginEntry,
								source: TRACK_SOURCES.header,
							})
						}
					>
						<Button size="sm">{tr("登录")}</Button>
					</Link>
				)
			)}

			{/* 语言：登录态在桌面收进用户菜单，其余情况保留独立按钮 */}
			{showLanguage && (
				<div className={user ? "contents md:hidden" : "contents"}>
					<ClientOnly>
						<Button
							variant="ghost"
							size="sm"
							onClick={() => onSelectLocale?.(locale === "zh" ? "en" : "zh")}
							title={tr("切换语言")}
							className="px-2 text-xs tracking-wide uppercase"
						>
							{locale === "zh" ? "EN" : "中文"}
						</Button>
					</ClientOnly>
				</div>
			)}

			{/* 主题：同上，登录态在桌面收进用户菜单 */}
			<div className={user ? "contents md:hidden" : "contents"}>
				<ThemeToggle preset={CLIENT_THEME} />
			</div>

			{/* 消息入口保留在栏内 */}
			{user && (
				<div className={desktopOnly}>
					<Link
						to="/messages"
						className={ICON_LINK_CLASS}
						aria-label={tr("消息中心")}
						title={tr("消息中心")}
						onClick={() =>
							trackClick({
								target: TRACK_TARGETS.messageCenter,
								source: TRACK_SOURCES.header,
							})
						}
					>
						<Bell className="h-4 w-4" />
					</Link>
				</div>
			)}

			{user && (
				<div className={desktopOnly}>
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								variant="ghost"
								size="sm"
								data-testid="user-menu-trigger"
								className="h-8 gap-1.5 px-2"
							>
								<User className="h-4 w-4 shrink-0" />
								<span className="max-w-[8rem] truncate">{user.username}</span>
								<ChevronDown className="h-3.5 w-3.5 shrink-0 text-foreground-tertiary" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="w-56">
							<DropdownMenuLabel>
								<span className="block truncate text-sm font-medium text-foreground">
									{user.username}
								</span>
								<span className="block truncate text-xs font-normal text-foreground-tertiary">
									{user.email}
								</span>
							</DropdownMenuLabel>

							{showLanguage && (
								<>
									<DropdownMenuSeparator />
									<DropdownMenuLabel className="text-xs font-normal text-foreground-tertiary">
										{tr("语言")}
									</DropdownMenuLabel>
									{LOCALE_OPTIONS.map((option) => (
										<DropdownMenuItem
											key={option.value}
											inset
											onSelect={() => onSelectLocale?.(option.value)}
										>
											{locale === option.value && (
												<Check className="absolute left-2 h-4 w-4" />
											)}
											{option.label}
										</DropdownMenuItem>
									))}
								</>
							)}

							<DropdownMenuSeparator />
							<DropdownMenuLabel className="text-xs font-normal text-foreground-tertiary">
								{tr("主题")}
							</DropdownMenuLabel>
							{THEME_OPTIONS.map((option) => (
								<DropdownMenuItem
									key={option.value}
									inset
									onSelect={() => setThemeMode(option.value)}
								>
									{themeMode === option.value && (
										<Check className="absolute left-2 h-4 w-4" />
									)}
									{option.label}
								</DropdownMenuItem>
							))}

							{extraItems.length > 0 && (
								<>
									<DropdownMenuSeparator />
									{extraItems.map((item) => (
										<DropdownMenuItem key={item.key} onSelect={item.onSelect}>
											{item.icon}
											{item.label}
										</DropdownMenuItem>
									))}
								</>
							)}

							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={handleLogout}>
								<LogOut />
								{tr("退出登录")}
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			)}
		</div>
	);
}
