/**
 * 员工门户外壳：顶部导航 + 账号操作区
 *
 * 采用顶部导航而非管理端的侧边栏：员工侧以「办事」为主，页面少、层级浅。
 * 右侧账号操作区复用前台 HeaderActions（同一套消息入口、主题与账号菜单）。
 * 业务导航项由衍生项目在此追加（基座只保留工作台与自助集成两个入口）。
 */
import { ApiOutlined, HomeOutlined, ProfileOutlined } from "@ant-design/icons";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Layout, Menu, theme } from "antd";
import type { ReactNode } from "react";
import { HeaderActions } from "#/client/components/site";

interface PortalLayoutProps {
	children: ReactNode;
	siteName?: string;
}

const NAV_ITEMS = [
	{ key: "/portal", icon: <ProfileOutlined />, label: "工作台" },
	// 自助入口：登录用户均可创建自己的用户令牌应用，无需额外权限码
	{ key: "/portal/integrations", icon: <ApiOutlined />, label: "集成" },
];

/** 当前地址对应的导航项：子路径归到所属父级 */
function navKeyOf(pathname: string): string {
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

	/** 账号菜单附加项：门户多一个「返回前台」入口 */
	const accountExtras = [
		{
			key: "home",
			label: "返回前台",
			icon: <HomeOutlined />,
			onSelect: () => void navigate({ to: "/" }),
		},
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
					items={NAV_ITEMS}
					onClick={({ key }) => void navigate({ to: key })}
					style={{
						flex: 1,
						minWidth: 0,
						borderBottom: "none",
						background: "transparent",
					}}
				/>
				<HeaderActions
					extraItems={accountExtras}
					onLoggedOut={() =>
						void navigate({ to: "/login", search: { redirect: "/portal" } })
					}
				/>
			</Layout.Header>
			<Layout.Content style={{ width: "100%" }}>{children}</Layout.Content>
		</Layout>
	);
}
