/**
 * 员工门户外壳：顶部导航 + 账号操作区
 *
 * 采用顶部导航而非管理端的侧边栏：员工侧以「办事」为主，页面少、层级浅。
 * 右侧账号操作区复用门户的 AccountActions（消息入口、主题与账号菜单）。
 *
 * 管理入口（表单管理 / 审批管理）按能力授权码决定可见性，服务端 guard 仍是唯一权威。
 */
import {
	ApiOutlined,
	AuditOutlined,
	CheckSquareOutlined,
	FileTextOutlined,
	LineChartOutlined,
	PartitionOutlined,
	ProfileOutlined,
	SettingOutlined,
} from "@ant-design/icons";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Layout, Menu, theme } from "antd";
import { type ReactNode, useEffect, useState } from "react";
import { getPortalPermissionsSFn } from "#/client/sfns/client-auth.functions";
import {
	CLIENT_PERMISSIONS,
	hasClientPermission,
} from "#/permissions/client-permissions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { AccountActions } from "./AccountActions";
import { useClientAuth } from "./ClientAuthProvider";

interface PortalLayoutProps {
	children: ReactNode;
	siteName?: string;
}

const NAV_ITEMS = [
	{ key: "/portal", icon: <FileTextOutlined />, label: "表单中心" },
	{ key: "/portal/instances", icon: <ProfileOutlined />, label: "我的数据" },
	{ key: "/portal/todos", icon: <CheckSquareOutlined />, label: "我的待办" },
	{ key: "/portal/approvals", icon: <AuditOutlined />, label: "审批" },
	{ key: "/portal/reports", icon: <LineChartOutlined />, label: "报表" },
	// 自助入口：登录用户均可创建自己的用户令牌应用，无需额外权限码
	{ key: "/portal/integrations", icon: <ApiOutlined />, label: "集成" },
];

/** 表单管理入口：仅持有 form-engine:manage 的用户可见 */
const MANAGE_NAV_ITEM = {
	key: "/portal/manage",
	icon: <SettingOutlined />,
	label: "表单管理",
};

/** 审批管理入口：持有 approval:manage 时可见 */
const APPROVAL_MANAGE_NAV_ITEM = {
	key: "/portal/manage/approval",
	icon: <PartitionOutlined />,
	label: "审批管理",
};

/** 当前地址对应的导航项：表单填写页归到「表单中心」，管理页归到「表单管理」 */
function navKeyOf(pathname: string): string {
	if (pathname.startsWith("/portal/manage/approval")) {
		return "/portal/manage/approval";
	}
	if (pathname.startsWith("/portal/manage")) return "/portal/manage";
	if (pathname.startsWith("/portal/approvals")) return "/portal/approvals";
	if (pathname.startsWith("/portal/instances")) return "/portal/instances";
	if (pathname.startsWith("/portal/todos")) return "/portal/todos";
	if (pathname.startsWith("/portal/reports")) return "/portal/reports";
	if (pathname.startsWith("/portal/integrations"))
		return "/portal/integrations";
	return "/portal";
}

export function PortalLayout({
	children,
	siteName = "FSDX",
}: PortalLayoutProps) {
	const { token } = theme.useToken();
	const navigate = useNavigate();
	const pathname = useLocation().pathname;
	const { user } = useClientAuth();
	const [permissions, setPermissions] = useState<string[]>([]);

	// 权限码决定管理入口是否可见；未登录 / 加载失败时按「不可见」处理
	useEffect(() => {
		if (!user) {
			setPermissions([]);
			return;
		}
		let alive = true;
		void (async () => {
			const [codes, err] = await sfnUnwrap(getPortalPermissionsSFn(), {
				silent: true,
			});
			if (!err && alive) setPermissions(codes ?? []);
		})();
		return () => {
			alive = false;
		};
	}, [user]);

	const canManage = hasClientPermission(
		permissions,
		CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE,
	);
	const canApproveManage = hasClientPermission(
		permissions,
		CLIENT_PERMISSIONS.APPROVAL_MANAGE,
	);
	const navItems = [
		...NAV_ITEMS,
		...(canManage ? [MANAGE_NAV_ITEM] : []),
		...(canApproveManage ? [APPROVAL_MANAGE_NAV_ITEM] : []),
	];

	return (
		<Layout style={{ minHeight: "100vh" }}>
			<Layout.Header
				style={{
					display: "flex",
					alignItems: "center",
					gap: 16,
					paddingInline: 24,
					background: token.colorBgContainer,
					borderBottom: `1px solid ${token.colorBorderSecondary}`,
					position: "sticky",
					top: 0,
					zIndex: 10,
				}}
			>
				<Link
					to="/portal"
					style={{ fontSize: 16, fontWeight: 600, color: token.colorText }}
				>
					{siteName} 工作台
				</Link>
				<Menu
					mode="horizontal"
					selectedKeys={[navKeyOf(pathname)]}
					items={navItems}
					onClick={({ key }) => void navigate({ to: key })}
					style={{
						flex: 1,
						minWidth: 0,
						borderBottom: "none",
						background: "transparent",
					}}
				/>
				<AccountActions
					onLoggedOut={() =>
						void navigate({
							to: "/portal/login",
							search: { redirect: undefined },
						})
					}
				/>
			</Layout.Header>
			<Layout.Content style={{ width: "100%" }}>{children}</Layout.Content>
		</Layout>
	);
}
