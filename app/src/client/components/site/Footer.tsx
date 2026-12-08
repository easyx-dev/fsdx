/**
 * 前台公共 Footer（SSR 端 shadcn/ui）
 * 导航链接通过 useTranslation 国际化
 */
import { Link } from "@tanstack/react-router";
import { useGlobalStore, useTranslation } from "#/client/components/providers";
import { ClientLogo } from "#/client/components/site";
import { TRACK_SOURCES, TRACK_TARGETS } from "#/client/track/track.constants";
import { trackClick } from "#/client/track/track.taxonomy";

export function Footer() {
	const year = new Date().getFullYear();
	const { t } = useTranslation();
	const { systemConfig } = useGlobalStore();
	const siteName = systemConfig?.site_name || "FSDX";

	return (
		<footer className="border-t border-border px-4 py-8 sm:py-10">
			<div className="mx-auto max-w-5xl">
				<div className="flex flex-col items-center gap-3 sm:flex-row sm:justify-between sm:gap-4">
					<div className="flex items-center gap-2 text-sm font-medium text-foreground">
						<ClientLogo height={28} />
						{siteName}
					</div>
					<nav className="flex flex-wrap items-center justify-center gap-3 text-sm text-muted-foreground sm:gap-4">
						<Link
							to="/"
							className="hover:text-foreground"
							onClick={() =>
								trackClick({
									target: TRACK_TARGETS.navLink,
									source: TRACK_SOURCES.footer,
									label: t("首页"),
								})
							}
						>
							{t("首页")}
						</Link>
						<Link
							to="/news"
							search={{ page: 1 }}
							className="hover:text-foreground"
							onClick={() =>
								trackClick({
									target: TRACK_TARGETS.navLink,
									source: TRACK_SOURCES.footer,
									label: t("新闻"),
								})
							}
						>
							{t("新闻")}
						</Link>
						<Link
							to="/about"
							className="hover:text-foreground"
							onClick={() =>
								trackClick({
									target: TRACK_TARGETS.navLink,
									source: TRACK_SOURCES.footer,
									label: t("关于"),
								})
							}
						>
							{t("关于")}
						</Link>
					</nav>
					<p className="text-xs text-muted-foreground sm:text-sm">
						&copy; {year} {siteName}. All rights reserved.
					</p>
				</div>
			</div>
		</footer>
	);
}
