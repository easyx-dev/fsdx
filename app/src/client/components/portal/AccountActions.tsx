/**
 * 门户账号操作区（antd）：消息入口 + 用户菜单（主题 / 附加项 / 退出登录）
 *
 * 门户界面对齐 antd 世界，故不复用前台 shadcn 版本；行为一致：未登录显示登录入口，
 * 登录后显示未读消息铃铛与用户菜单。
 */
import {
	BellOutlined,
	CheckOutlined,
	LogoutOutlined,
	UserOutlined,
} from "@ant-design/icons";
import { type ThemeMode, useThemeMode } from "@fsdx/ui-ssr/theme";
import { Link, useNavigate } from "@tanstack/react-router";
import type { MenuProps } from "antd";
import { Badge, Button, Dropdown, Space, theme } from "antd";
import { type ReactNode, useEffect, useState } from "react";
import { getMyUnreadCountSFn } from "#/client/sfns/message.functions";
import { CLIENT_THEME } from "#/client/theme/themes";
import { track } from "#/client/track/track";
import { TRACK_SOURCES, TRACK_TARGETS } from "#/client/track/track.constants";
import { trackClick } from "#/client/track/track.taxonomy";
import { sfnUnwrap } from "#/utils/sfn-error";
import { useClientAuth } from "./ClientAuthProvider";

/** 账号菜单附加项（宿主注入，如「返回前台」） */
export interface AccountActionExtraItem {
	key: string;
	label: string;
	icon?: ReactNode;
	onSelect: () => void;
}

interface AccountActionsProps {
	extraItems?: AccountActionExtraItem[];
	/** 退出登录后的跳转（缺省停在当前页） */
	onLoggedOut?: () => void;
}

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
	{ value: "light", label: "亮色" },
	{ value: "dark", label: "暗色" },
	{ value: "auto", label: "跟随系统" },
];

export function AccountActions({
	extraItems = [],
	onLoggedOut,
}: AccountActionsProps) {
	const { token } = theme.useToken();
	const navigate = useNavigate();
	const { user, logout, isLoading } = useClientAuth();
	const { mode: themeMode, setMode: setThemeMode } = useThemeMode(CLIENT_THEME);
	const [unread, setUnread] = useState(0);

	// 未读数仅在登录态下轮询一次挂载值：消息页会自行刷新，避免这里过度请求
	useEffect(() => {
		if (!user) {
			setUnread(0);
			return;
		}
		let alive = true;
		void (async () => {
			const [count] = await sfnUnwrap(getMyUnreadCountSFn(), { silent: true });
			if (alive) setUnread(count ?? 0);
		})();
		return () => {
			alive = false;
		};
	}, [user]);

	const handleLogout = async () => {
		track("Logout", {});
		await logout();
		onLoggedOut?.();
	};

	const menuItems: MenuProps["items"] = [
		{
			key: "identity",
			label: (
				<div style={{ paddingBlock: 4 }}>
					<div style={{ fontWeight: 500 }}>{user?.username}</div>
					<div style={{ fontSize: 12, color: token.colorTextTertiary }}>
						{user?.email}
					</div>
				</div>
			),
			disabled: true,
		},
		{ type: "divider" },
		{
			key: "theme",
			label: "主题",
			children: THEME_OPTIONS.map((option) => ({
				key: option.value,
				label: option.label,
				icon: themeMode === option.value ? <CheckOutlined /> : undefined,
				onClick: () => setThemeMode(option.value),
			})),
		},
		...(extraItems.length > 0
			? [
					{ type: "divider" as const },
					...extraItems.map((item) => ({
						key: item.key,
						label: item.label,
						icon: item.icon,
						onClick: item.onSelect,
					})),
				]
			: []),
		{ type: "divider" as const },
		{
			key: "logout",
			label: "退出登录",
			icon: <LogoutOutlined />,
			onClick: () => void handleLogout(),
		},
	];

	if (isLoading) {
		return <Button loading type="text" />;
	}

	if (!user) {
		return (
			<Button
				onClick={() => {
					trackClick({
						target: TRACK_TARGETS.loginEntry,
						source: TRACK_SOURCES.header,
					});
					void navigate({
						to: "/portal/login",
						search: { redirect: undefined },
					});
				}}
			>
				登录
			</Button>
		);
	}

	return (
		<Space size={4}>
			<Link
				to="/portal/messages"
				title="消息中心"
				aria-label="消息中心"
				onClick={() =>
					trackClick({
						target: TRACK_TARGETS.messageCenter,
						source: TRACK_SOURCES.header,
					})
				}
			>
				<Badge count={unread} size="small" offset={[-2, 2]}>
					<Button type="text" icon={<BellOutlined />} />
				</Badge>
			</Link>
			<Dropdown menu={{ items: menuItems }} trigger={["click"]}>
				<Button
					type="text"
					icon={<UserOutlined />}
					data-testid="user-menu-trigger"
				>
					{user.username}
				</Button>
			</Dropdown>
		</Space>
	);
}
