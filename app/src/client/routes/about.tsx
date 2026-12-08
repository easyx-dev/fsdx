/**
 * 关于页面
 */

import { Card, CardContent, CardHeader, CardTitle } from "@fsdx/ui-ssr/ui";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "#/client/components/providers";

export const Route = createFileRoute("/about")({
	component: About,
});

function About() {
	const { t } = useTranslation();

	return (
		<main className="mx-auto max-w-3xl px-4 py-8 sm:py-16">
			<Card>
				<CardHeader className="p-4 sm:p-6">
					<CardTitle className="text-xl sm:text-2xl">
						{t("关于本项目")}
					</CardTitle>
				</CardHeader>
				<CardContent className="space-y-4 p-4 pt-0 sm:space-y-6 sm:p-6 sm:pt-0">
					<p className="text-sm leading-6 text-muted-foreground sm:text-base sm:leading-7">
						{t(
							"本项目是基于 TanStack Start 构建的全栈开发工程基座。内置双端认证/RBAC、缓存、事件埋点、操作审计、国际化、文件存储等基础设施，并附新闻业务示例，可快速扩展为任意业务系统。",
						)}
					</p>
					<div className="grid gap-4 sm:grid-cols-2">
						<Card>
							<CardHeader className="p-4 sm:p-5">
								<CardTitle className="text-sm sm:text-base">
									{t("技术栈")}
								</CardTitle>
							</CardHeader>
							<CardContent className="p-4 pt-0 sm:p-5 sm:pt-0">
								<ul className="space-y-1 text-xs text-muted-foreground sm:text-sm">
									<li>TanStack Start (SSR)</li>
									<li>React 19 + TypeScript</li>
									<li>antd v6 管理后台</li>
									<li>Tailwind CSS + shadcn/ui</li>
									<li>PostgreSQL + Drizzle ORM</li>
								</ul>
							</CardContent>
						</Card>
						<Card>
							<CardHeader className="p-4 sm:p-5">
								<CardTitle className="text-sm sm:text-base">
									{t("核心功能")}
								</CardTitle>
							</CardHeader>
							<CardContent className="p-4 pt-0 sm:p-5 sm:pt-0">
								<ul className="space-y-1 text-xs text-muted-foreground sm:text-sm">
									<li>{t("新闻发布与管理")}</li>
									<li>{t("RBAC 权限控制")}</li>
									<li>{t("字典与系统配置")}</li>
									<li>{t("文件上传管理")}</li>
									<li>{t("日志查询分析")}</li>
								</ul>
							</CardContent>
						</Card>
					</div>
				</CardContent>
			</Card>
		</main>
	);
}
