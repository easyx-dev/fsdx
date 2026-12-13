/**
 * 我的消息：站内信列表（筛选 / 已读 / 全部已读 / 删除 / 站内与外链跳转）
 *
 * 原前台 SSR 版本迁到门户并改走 antd（业务线无 SSR 站点），接口与交互保持一致。
 */
import {
	CheckOutlined,
	DeleteOutlined,
	LinkOutlined,
	MailOutlined,
} from "@ant-design/icons";
import { message as antdMessage, modal } from "@fsdx/ui-spa/antd-static";
import { createFileRoute } from "@tanstack/react-router";
import {
	Button,
	Card,
	Empty,
	List,
	Segmented,
	Space,
	Tag,
	Typography,
} from "antd";
import { useCallback, useEffect, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	deleteMyMessageSFn,
	getMyMessagesSFn,
	getMyUnreadCountSFn,
	markAllMyMessagesAsReadSFn,
	markMyMessageAsReadSFn,
} from "#/client/sfns/message.functions";
import { TRACK_SOURCES, TRACK_TARGETS } from "#/client/track/track.constants";
import { trackInteract } from "#/client/track/track.taxonomy";
import { MESSAGE_CATEGORY_LABELS } from "#/constants/message-categories";
import type { MessageRecord } from "#/services/message/message.server";
import { sfnUnwrap } from "#/utils/sfn-error";

export const Route = createFileRoute("/portal/_portal/messages")({
	component: PortalMessagesPage,
});

const PAGE_SIZE = 10;

/**
 * 消息跳转链接白名单：站内只接受单个 `/` 开头的路径（排除协议相对链接），
 * 外部只接受 http(s)，避免 `javascript:` 被当成可点击入口。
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

function PortalMessagesPage() {
	const [records, setRecords] = useState<MessageRecord[]>([]);
	const [page, setPage] = useState(1);
	const [total, setTotal] = useState(0);
	const [unread, setUnread] = useState(0);
	const [status, setStatus] = useState<"all" | "unread" | "read">("all");
	const [loading, setLoading] = useState(false);

	const load = useCallback(
		async (nextPage: number, nextStatus: typeof status) => {
			setLoading(true);
			const [result] = await sfnUnwrap(
				getMyMessagesSFn({
					data: {
						page: nextPage,
						pageSize: PAGE_SIZE,
						status: nextStatus === "all" ? undefined : nextStatus,
					},
				}),
			);
			setLoading(false);
			if (!result) return;
			setRecords(result.records);
			setPage(result.page);
			setTotal(result.total);
		},
		[],
	);

	const refreshUnread = useCallback(async () => {
		// 未读数获取失败不阻塞操作，静默处理
		const [count] = await sfnUnwrap(getMyUnreadCountSFn(), { silent: true });
		if (count === null) return;
		setUnread(count);
	}, []);

	useEffect(() => {
		void load(1, "all");
		void refreshUnread();
	}, [load, refreshUnread]);

	const handleSwitch = (next: typeof status) => {
		setStatus(next);
		void load(1, next);
	};

	/** 标记单条已读：改变业务状态的互动走 Interact（成功与失败都要能统计） */
	const handleMarkRead = async (id: string) => {
		const [, err] = await sfnUnwrap(markMyMessageAsReadSFn({ data: { id } }));
		trackInteract({
			target: TRACK_TARGETS.messageRead,
			source: TRACK_SOURCES.page,
			result: err ? "failed" : "success",
		});
		if (err) return;
		setRecords((prev) =>
			prev.map((item) => (item.id === id ? { ...item, status: "read" } : item)),
		);
		await refreshUnread();
	};

	const handleMarkAllRead = async () => {
		const [, err] = await sfnUnwrap(markAllMyMessagesAsReadSFn());
		trackInteract({
			target: TRACK_TARGETS.messageReadAll,
			source: TRACK_SOURCES.page,
			result: err ? "failed" : "success",
		});
		if (err) return;
		setRecords((prev) => prev.map((item) => ({ ...item, status: "read" })));
		await refreshUnread();
		antdMessage.success("已全部标记为已读");
	};

	const handleDelete = (record: MessageRecord) => {
		modal.confirm({
			title: `确定删除「${record.title}」？`,
			onOk: async () => {
				const [result] = await sfnUnwrap(
					deleteMyMessageSFn({ data: { id: record.id } }),
				);
				if (!result) return;
				await load(page, status);
				await refreshUnread();
				antdMessage.success("已删除");
			},
		});
	};

	/** 点击消息：先标记已读，再按链接跳转（站内同源跳转，外链新窗口） */
	const handleOpenLink = async (record: MessageRecord) => {
		if (record.status === "unread") await handleMarkRead(record.id);
		const target = resolveMessageLink(record.relatedLink);
		if (!target) return;
		if (target.external) {
			window.open(target.href, "_blank", "noopener,noreferrer");
			return;
		}
		window.location.assign(target.href);
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} style={{ width: "100%" }}>
				<div style={{ display: "flex", alignItems: "center", gap: 12 }}>
					<Typography.Title level={4} style={{ margin: 0 }}>
						我的消息
					</Typography.Title>
					<Tag color="processing">未读 {unread}</Tag>
					<div style={{ flex: 1 }} />
					<Segmented
						value={status}
						onChange={(value) => handleSwitch(value as typeof status)}
						options={[
							{ label: "全部", value: "all" },
							{ label: "未读", value: "unread" },
							{ label: "已读", value: "read" },
						]}
					/>
					<Button
						icon={<CheckOutlined />}
						disabled={unread === 0}
						onClick={() => void handleMarkAllRead()}
					>
						全部已读
					</Button>
				</div>

				<Card styles={{ body: { padding: 0 } }}>
					{records.length === 0 && !loading ? (
						<Empty description="暂无消息" style={{ padding: 48 }} />
					) : (
						<List
							loading={loading}
							dataSource={records}
							pagination={
								total > PAGE_SIZE
									? {
											current: page,
											pageSize: PAGE_SIZE,
											total,
											showSizeChanger: false,
											onChange: (next) => void load(next, status),
										}
									: false
							}
							renderItem={(record) => (
								<List.Item
									actions={[
										<Button
											key="read"
											type="link"
											size="small"
											disabled={record.status === "read"}
											icon={<CheckOutlined />}
											onClick={() => void handleMarkRead(record.id)}
										>
											已读
										</Button>,
										<Button
											key="delete"
											type="link"
											size="small"
											danger
											icon={<DeleteOutlined />}
											onClick={() => handleDelete(record)}
										>
											删除
										</Button>,
									]}
								>
									<List.Item.Meta
										avatar={<MailOutlined />}
										title={
											<Space size={8}>
												{record.status === "unread" && (
													<Tag color="red">未读</Tag>
												)}
												<Typography.Text strong>{record.title}</Typography.Text>
												<Tag>
													{MESSAGE_CATEGORY_LABELS[record.category] ??
														record.category}
												</Tag>
											</Space>
										}
										description={
											<Space direction="vertical" size={4}>
												<Typography.Text type="secondary">
													{record.content}
												</Typography.Text>
												<Space size={12}>
													<Typography.Text
														type="secondary"
														style={{ fontSize: 12 }}
													>
														{record.createdAt.toLocaleString("zh-CN")}
													</Typography.Text>
													{resolveMessageLink(record.relatedLink) && (
														<Button
															type="link"
															size="small"
															icon={<LinkOutlined />}
															onClick={() => void handleOpenLink(record)}
														>
															查看详情
														</Button>
													)}
												</Space>
											</Space>
										}
									/>
								</List.Item>
							)}
						/>
					)}
				</Card>
			</Space>
		</PortalPage>
	);
}
