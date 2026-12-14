/**
 * 用户标识单元格：把只读数据里的 client_user.id 显示为可读用户名，悬停查看资料
 *
 * 埋点事件、审计记录等只读数据只存 `client_user.id`，直接展示是裸 uuid。
 * 父级用 `useClientUserBriefs` 批量解析后传入即显示用户名；解析不到（无查看权限、
 * 已物理删除、数据来自外部注入）时回退到短 id 并保留完整 id 可复制，避免安静地显示空白。
 *
 * 提示层内不再嵌 antd 自带 tooltip（如 Typography 的 copyable），否则与外层提示叠成两层浮层。
 */
import { CheckOutlined, CopyOutlined } from "@ant-design/icons";
import { copyToClipboard } from "@fsdx/lib/clipboard";
import { formatDateTimeValue } from "@fsdx/ui-spa/table";
import { Tooltip } from "antd";
import { useEffect, useState } from "react";
import type { ClientUserBrief } from "#/services/client-user/client-user.server";
import { DictTag } from "./forms/DictTag";

interface UserRefCellProps {
	/** 客户端用户 id；未解析出资料时作为兜底展示 */
	userId?: string | null;
	/** 父级批量解析出的资料；缺省表示未解析 */
	user?: ClientUserBrief | null;
	/** 既无 id 也无资料时的占位文案 */
	emptyText?: string;
}

/** 提示层定宽：grid 的 `1fr` 列在收缩容器里会退化成 min-content，uuid 会折行 */
const TOOLTIP_WIDTH = 420;

/** 标签列定宽：容下最长的「注册时间」，各行取值从同一竖向位置开始 */
const LABEL_WIDTH = 72;

/** 未解析出资料时的短 id：保留可辨识前缀，完整值在提示里 */
function shortId(id: string): string {
	return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/** 时间展示口径与表格时间列一致 */
function formatTime(value: Date | string | null): string {
	return formatDateTimeValue(value, "dateTimeMinute") ?? "—";
}

/** ID 文本 + 复制按钮（用图标反馈，不用 tooltip 以免与外层浮层叠加） */
function CopyableId({ id }: { id: string }) {
	const [copied, setCopied] = useState(false);

	useEffect(() => {
		if (!copied) return;
		const timer = setTimeout(() => setCopied(false), 1500);
		return () => clearTimeout(timer);
	}, [copied]);

	return (
		<span className="flex items-center gap-1.5">
			<span className="font-mono text-xs break-all">{id}</span>
			<button
				type="button"
				aria-label={copied ? "已复制用户 ID" : "复制用户 ID"}
				onClick={() => {
					void copyToClipboard(id).then((ok) => setCopied(ok));
				}}
				className="shrink-0 cursor-pointer border-0 bg-transparent p-0 text-xs text-foreground-secondary hover:text-foreground"
			>
				{copied ? <CheckOutlined /> : <CopyOutlined />}
			</button>
		</span>
	);
}

/** 提示层里的一行：标签定宽，取值左对齐 */
function Field({
	label,
	children,
}: {
	label: string;
	children: React.ReactNode;
}) {
	return (
		<>
			<dt
				className="whitespace-nowrap py-0.5 text-foreground-secondary"
				style={{ width: LABEL_WIDTH }}
			>
				{label}
			</dt>
			<dd className="m-0 min-w-0 py-0.5 break-words">{children}</dd>
		</>
	);
}

/** 提示层内容：用户资料 */
function UserBriefCard({
	userId,
	user,
}: {
	userId: string;
	user: ClientUserBrief;
}) {
	return (
		<dl
			className="m-0 grid gap-x-3 text-xs"
			style={{
				width: TOOLTIP_WIDTH,
				gridTemplateColumns: `${LABEL_WIDTH}px 1fr`,
			}}
		>
			<Field label="用户名">
				<span className="font-medium">{user.username}</span>
				{user.isDeleted && (
					<span className="ml-1.5 text-foreground-tertiary">（已注销）</span>
				)}
			</Field>
			<Field label="邮箱">{user.email ?? "—"}</Field>
			<Field label="状态">
				<DictTag dictSlug="user_status" value={user.status} />
			</Field>
			<Field label="注册时间">{formatTime(user.createdAt)}</Field>
			<Field label="最近登录">{formatTime(user.lastLoginAt)}</Field>
			<Field label="用户 ID">
				<CopyableId id={userId} />
			</Field>
		</dl>
	);
}

export function UserRefCell({
	userId,
	user,
	emptyText = "—",
}: UserRefCellProps) {
	if (!userId)
		return <span className="text-muted-foreground">{emptyText}</span>;
	if (!user) {
		return (
			<Tooltip title={<CopyableId id={userId} />}>
				<span className="font-mono text-xs">{shortId(userId)}</span>
			</Tooltip>
		);
	}
	return (
		<Tooltip title={<UserBriefCard userId={userId} user={user} />}>
			<span className="cursor-default">{user.username}</span>
		</Tooltip>
	);
}
