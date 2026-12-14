/**
 * 新闻列表页（SSR）：分页展示已发布新闻
 */

import {
	Badge,
	Card,
	CardContent,
	CardDescription,
	CardHeader,
	CardTitle,
} from "@fsdx/ui-ssr/ui";
import {
	createFileRoute,
	Link,
	stripSearchParams,
} from "@tanstack/react-router";
import dayjs from "dayjs";
import { useTranslation } from "#/client/components/providers";
import type { NewsRecord } from "#/services/news/news.server";
import { getDisplayErrorMessage } from "#/utils/error-utils";
import { getPublishedNewsListSFn } from "./-mods/news.functions";

export const Route = createFileRoute("/news/")({
	component: NewsListPage,
	// 分页状态落在 URL 查询串（?page=N）：可深链分享、前进后退可达
	// page=1 为默认值，由 stripSearchParams 从 URL 剔除，第 1 页保持 /news 的干净路径
	validateSearch: (search: Record<string, unknown>) => {
		const page = Number(search.page);
		return { page: Number.isInteger(page) && page > 0 ? page : 1 };
	},
	search: { middlewares: [stripSearchParams({ page: 1 })] },
	loaderDeps: ({ search }) => ({ page: search.page }),
	loader: async ({ deps }) =>
		await getPublishedNewsListSFn({ data: { page: deps.page } }),
	errorComponent: NewsListError,
});

function NewsListError({ error }: { error: unknown }) {
	const { t } = useTranslation();
	const msg = getDisplayErrorMessage(error) ?? t("加载失败，请稍后重试");
	return (
		<main className="mx-auto max-w-5xl px-4 py-8 sm:py-12">
			<header className="mb-6 sm:mb-10">
				<h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
					新闻资讯
				</h1>
			</header>
			<div className="py-20 text-center">
				<p className="text-sm text-destructive">{msg}</p>
			</div>
		</main>
	);
}

function NewsListPage() {
	const data = Route.useLoaderData();
	const { records, total, page, pageSize } = data;
	const totalPages = Math.ceil(total / pageSize);
	const { t, locale } = useTranslation();

	return (
		<main className="mx-auto max-w-5xl px-4 py-8 sm:py-12 max-sm:px-3 max-sm:py-6">
			<header className="mb-6 sm:mb-10">
				<h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
					{t("新闻资讯")}
				</h1>
				<p className="mt-1 text-sm text-muted-foreground sm:mt-2">
					{t("共 {{total}} 篇", { total })}
				</p>
			</header>

			{records.length === 0 ? (
				<div className="py-20 text-center text-sm text-muted-foreground">
					{t("暂无新闻")}
				</div>
			) : (
				<div className="grid gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
					{records.map((item: NewsRecord) => (
						<Link key={item.id} to="/news/$slug" params={{ slug: item.slug }}>
							<Card className="h-full transition-all hover:shadow-md hover:border-primary/30">
								<CardHeader className="p-4 sm:p-6">
									<div className="flex items-start justify-between gap-2">
										<CardTitle className="line-clamp-2 text-base sm:text-lg">
											{item.title}
										</CardTitle>
										{item.isPinned && (
											<Badge variant="secondary" className="shrink-0 text-xs">
												{t("置顶")}
											</Badge>
										)}
									</div>
									{item.description && (
										<CardDescription className="line-clamp-3 text-xs sm:text-sm">
											{item.description}
										</CardDescription>
									)}
								</CardHeader>
								<CardContent className="p-4 pt-0 sm:p-6 sm:pt-0">
									<time className="text-xs text-muted-foreground">
										{item.publishedAt
											? dayjs(item.publishedAt).format(
													locale.startsWith("zh")
														? "YYYY年M月D日"
														: "MMMM D, YYYY",
												)
											: ""}
									</time>
								</CardContent>
							</Card>
						</Link>
					))}
				</div>
			)}

			{totalPages > 1 && (
				<nav className="mt-8 flex flex-wrap items-center justify-center gap-1.5 sm:mt-10 sm:gap-2">
					{Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
						<Link
							key={p}
							to="/news"
							search={{ page: p }}
							className={`min-w-[2rem] rounded-md border px-2.5 py-1.5 text-center text-sm transition-colors sm:px-3 ${
								p === page
									? "border-primary bg-primary text-primary-foreground"
									: "border-border text-foreground hover:bg-accent"
							}`}
						>
							{p}
						</Link>
					))}
				</nav>
			)}
		</main>
	);
}
