/**
 * 客户端消息中心页面（SSR）
 * 列表分页展示消息，支持标记已读/删除；含「通知渠道设置」
 */

import {
	Badge,
	Button,
	Card,
	CardContent,
	CardHeader,
	CardTitle,
} from "@fsdx/ui-ssr/ui";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useTranslation } from "#/client/components/providers";
import { getCurrentClientSFn } from "#/client/sfns/client-auth.functions";
import {
	deleteMyMessageSFn,
	getMyMessageListSFn,
	getMyUnreadCountSFn,
	markAllMyMessagesAsReadSFn,
	markMyMessageAsReadSFn,
} from "#/client/sfns/message.functions";
import { trackInteract } from "#/client/track/track.taxonomy";
import { MESSAGE_CATEGORY_LABELS } from "#/constants/message-categories";
import { TRACK_SOURCES, TRACK_TARGETS } from "#/constants/track.constants";
import type { MessageRecord } from "#/services/message/message.server";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/messages")({
	beforeLoad: async () => {
		const user = await getCurrentClientSFn();
		if (!user) throw redirect({ to: "/login" });
	},
	loader: async () => {
		const [result, unread] = await Promise.all([
			getMyMessageListSFn({ data: { page: 1 } }),
			getMyUnreadCountSFn(),
		]);
		return { result, unread };
	},
	component: MessagesPage,
});

const PAGE_SIZE = 10;

/**
 * 消息跳转链接白名单
 *
 * 站内只接受单个 `/` 开头的路径（排除 `//host` 协议相对链接），
 * 外部只接受 http(s)，避免管理员随手填写的 `javascript:` 被当成可点击入口。
 */
function resolveMessageLink(
	link: string | null,
): { href: string; external: boolean } | null {
	if (!link) return null;
	if (link.startsWith("/") && !link.startsWith("//")) {
		return { href: link, external: false };
	}
	try {
		const url = new URL(link);
		if (url.protocol === "http:" || url.protocol === "https:") {
			return { href: url.toString(), external: true };
		}
	} catch {
		// 非法绝对地址按无链接处理
	}
	return null;
}

/** 消息类型点颜色映射 */
const CATEGORY_DOT_COLORS: Record<string, string> = {
	system: "bg-neutral-400",
	notification: "bg-primary",
	ops: "bg-destructive",
};

function MessagesPage() {
	const { t } = useTranslation();
	const navigate = useNavigate();
	const initial = Route.useLoaderData();
	const [records, setRecords] = useState<MessageRecord[]>(
		initial.result.records,
	);
	const [page, setPage] = useState(initial.result.page);
	const [total, setTotal] = useState(initial.result.total);
	const [unread, setUnread] = useState(initial.unread);
	const [status, setStatus] = useState<"all" | "unread" | "read">("all");
	const [loading, setLoading] = useState(false);

	/** 拉取消息列表 */
	const load = useCallback(async (p: number, s: typeof status) => {
		setLoading(true);
		const [result] = await sfnUnwrap(
			getMyMessageListSFn({
				data: {
					page: p,
					pageSize: PAGE_SIZE,
					status: s === "all" ? undefined : s,
				},
			}),
		);
		setLoading(false);
		if (!result) return;
		setRecords(result.records);
		setPage(result.page);
		setTotal(result.total);
	}, []);

	/** 刷新未读数 */
	const refreshUnread = useCallback(async () => {
		// 未读数获取失败不阻塞操作，静默处理
		const [count] = await sfnUnwrap(getMyUnreadCountSFn(), {
			silent: true,
		});
		if (count === null) return;
		setUnread(count);
	}, []);

	/** 标记单条已读 */
	const handleMarkRead = async (id: string) => {
		const [, err] = await sfnUnwrap(markMyMessageAsReadSFn({ data: { id } }));
		// 改变业务状态的互动走 Interact（成功与失败都要能统计）
		trackInteract({
			target: TRACK_TARGETS.messageRead,
			source: TRACK_SOURCES.page,
			result: err ? "failed" : "success",
		});
		if (err) return;
		setRecords((prev) =>
			prev.map((r) => (r.id === id ? { ...r, status: "read" } : r)),
		);
		await refreshUnread();
	};

	/** 点击消息：先标记已读，再按链接跳转（站内 SPA，外链新窗口） */
	const openMessage = async (msg: MessageRecord) => {
		if (msg.status === "unread") await handleMarkRead(msg.id);
		const link = resolveMessageLink(msg.relatedLink);
		if (!link) return;
		if (link.external) {
			window.open(link.href, "_blank", "noopener,noreferrer");
			return;
		}
		const url = new URL(link.href, window.location.origin);
		const search = Object.fromEntries(url.searchParams.entries());
		await navigate({
			to: url.pathname,
			search,
			hash: url.hash || undefined,
		} as never);
	};

	const handleMarkAllRead = async () => {
		const [, err] = await sfnUnwrap(markAllMyMessagesAsReadSFn());
		trackInteract({
			target: TRACK_TARGETS.messageReadAll,
			source: TRACK_SOURCES.page,
			result: err ? "failed" : "success",
		});
		if (err) return;
		setRecords((prev) => prev.map((r) => ({ ...r, status: "read" })));
		await refreshUnread();
		toast.success(t("已全部标记为已读"));
	};

	const handleDelete = async (id: string) => {
		const [result] = await sfnUnwrap(deleteMyMessageSFn({ data: { id } }));
		if (!result) return;
		if (result.success) {
			setRecords((prev) => prev.filter((r) => r.id !== id));
			setTotal((v: number) => Math.max(0, v - 1));
			await refreshUnread();
			toast.success(t("已删除"));
		}
	};

	return (
		<main className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
			<header className="mb-6 flex items-center justify-between gap-3 sm:mb-8">
				<div>
					<h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
						{t("消息中心")}
					</h1>
					<div className="mt-2"></div>
				</div>
				{unread > 0 && (
					<Button variant="outline" size="sm" onClick={handleMarkAllRead}>
						{t("全部已读")}
					</Button>
				)}
			</header>

			{/* 状态筛选 */}
			<div className="mb-4 flex items-center gap-2">
				{(["all", "unread", "read"] as const).map((s) => (
					<Button
						key={s}
						variant={status === s ? "default" : "outline"}
						size="sm"
						onClick={() => {
							setStatus(s);
							void load(1, s);
						}}
					>
						{s === "all" && t("全部")}
						{s === "unread" &&
							`${t("未读")}${unread > 0 ? ` (${unread})` : ""}`}
						{s === "read" && t("已读")}
					</Button>
				))}
			</div>

			{/* 消息列表 */}
			<div className="space-y-3">
				{records.map((msg) => {
					const link = resolveMessageLink(msg.relatedLink);
					return (
						<Card
							key={msg.id}
							className={msg.status === "unread" ? "border-primary/60" : ""}
						>
							<CardHeader className="pb-2">
								<div className="flex items-center justify-between gap-3">
									<CardTitle className="flex min-w-0 items-center gap-2 text-base">
										{msg.status === "unread" && (
											<span
												className={`h-2 w-2 shrink-0 rounded-full ${CATEGORY_DOT_COLORS[msg.category] ?? "bg-neutral-400"}`}
											/>
										)}
										{link ? (
											<a
												href={link.href}
												target={link.external ? "_blank" : undefined}
												rel={link.external ? "noopener noreferrer" : undefined}
												className="truncate underline-offset-4 hover:text-primary hover:underline"
												onClick={(event) => {
													if (link.external) {
														if (msg.status === "unread") {
															void handleMarkRead(msg.id);
														}
														return;
													}
													event.preventDefault();
													void openMessage(msg);
												}}
											>
												{msg.title}
											</a>
										) : (
											<span className="truncate">{msg.title}</span>
										)}
									</CardTitle>
									<Badge variant="secondary" className="shrink-0 text-xs">
										{MESSAGE_CATEGORY_LABELS[msg.category] ?? msg.category}
									</Badge>
								</div>
							</CardHeader>
							<CardContent className="pt-2">
								{msg.content && (
									<p className="text-sm whitespace-pre-wrap text-muted-foreground">
										{msg.content}
									</p>
								)}
								<div className="mt-3 flex items-center justify-between gap-3">
									<time className="text-xs text-muted-foreground">
										{new Date(msg.createdAt).toLocaleString("zh-CN")}
									</time>
									<div className="flex items-center gap-2">
										{link && (
											<Button
												variant="ghost"
												size="sm"
												onClick={() => void openMessage(msg)}
											>
												{t("查看详情")}
											</Button>
										)}
										{msg.status === "unread" && (
											<Button
												variant="ghost"
												size="sm"
												onClick={() => void handleMarkRead(msg.id)}
											>
												{t("已读")}
											</Button>
										)}
										<Button
											variant="ghost"
											size="sm"
											className="text-destructive hover:text-destructive"
											onClick={() => void handleDelete(msg.id)}
										>
											{t("删除")}
										</Button>
									</div>
								</div>
							</CardContent>
						</Card>
					);
				})}
				{records.length === 0 && !loading && (
					<div className="py-16 text-center text-sm text-muted-foreground">
						{t("暂无消息")}
					</div>
				)}
			</div>

			{/* 分页 */}
			{total > PAGE_SIZE && (
				<div className="mt-6 flex items-center justify-center gap-3">
					<Button
						variant="outline"
						size="sm"
						disabled={page <= 1 || loading}
						onClick={() => void load(page - 1, status)}
					>
						{t("上一页")}
					</Button>
					<span className="text-sm text-muted-foreground">
						{page} / {Math.max(1, Math.ceil(total / PAGE_SIZE))}
					</span>
					<Button
						variant="outline"
						size="sm"
						disabled={page >= Math.ceil(total / PAGE_SIZE) || loading}
						onClick={() => void load(page + 1, status)}
					>
						{t("下一页")}
					</Button>
				</div>
			)}
		</main>
	);
}
