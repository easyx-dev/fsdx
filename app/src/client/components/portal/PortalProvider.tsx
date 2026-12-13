/**
 * 员工门户提供器：客户端渲染的 antd 外壳
 *
 * 与管理端 AdminProvider 的差异只有主题预设与布局：这里复用前台主题（CLIENT_THEME）
 * 与客户端认证 Context。门户 SFn 只认 clientAuthGuard，业务权限由各业务模块自行叠加。
 */
import { StyleProvider } from "@ant-design/cssinjs";
import { AntdStaticBridge, message } from "@fsdx/ui-spa/antd-static";
import { enableColumnBudgetWarning } from "@fsdx/ui-spa/table";
import { useThemeMode } from "@fsdx/ui-ssr/theme";
import { useLocation } from "@tanstack/react-router";
import { App, theme as antdTheme, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { useEffect, useMemo } from "react";
import { SfnErrorNotice } from "#/client/components/SfnErrorNotice";
import { CLIENT_THEME } from "#/client/theme/themes";
import {
	startRouteTracking,
	stopRouteTracking,
	init as trackInit,
} from "#/client/track/track";
import { registerSfnNotifier } from "#/utils/sfn-error";
import { ClientAuthProvider } from "./ClientAuthProvider";
import { PortalLayout } from "./PortalLayout";
import { PortalThemeContext } from "./portal-theme";

// 开发期开启列宽预算校验（与管理端同口径）
if (import.meta.env.DEV) {
	enableColumnBudgetWarning();
}

/** 独立窗口路由：登录 / 注册 / 找回密码不套门户公共顶栏 */
const STANDALONE_PATHS = [
	"/portal/login",
	"/portal/register",
	"/portal/forgot-password",
];

export function PortalProvider({
	children,
	siteName = "FSDX",
}: {
	children: React.ReactNode;
	siteName?: string;
}) {
	const pathname = useLocation().pathname;
	const isStandalone = STANDALONE_PATHS.includes(pathname);
	const { mode, setMode, isDark, scheme } = useThemeMode(CLIENT_THEME);

	// 门户错误提示走 antd message（与前台 sonner 分开，避免 SPA 内两套提示并存）
	useEffect(
		() =>
			registerSfnNotifier((info) =>
				message.error({
					content: <SfnErrorNotice info={info} />,
					duration: 8,
				}),
			),
		[],
	);

	const ctxValue = useMemo(
		() => ({ mode, setMode, isDark }),
		[mode, setMode, isDark],
	);

	// 客户端埋点 SDK：门户是唯一的浏览器侧业务入口，启动即接管 PageView 与路由切换
	useEffect(() => {
		trackInit({ autoPageView: true });
		startRouteTracking();
		return stopRouteTracking;
	}, []);

	return (
		<StyleProvider layer>
			<PortalThemeContext.Provider value={ctxValue}>
				<ConfigProvider
					locale={zhCN}
					theme={{
						token: {
							// 与前台同色：客户端紫色品牌，随明暗切换
							colorPrimary: scheme.antdColorPrimary,
							colorInfo: scheme.antdColorPrimary,
							// 微圆角风格：antd 6 borderRadius 取 3px，派生圆角同步收窄
							borderRadius: 3,
							// 暗色下主色为亮紫：主按钮文字、开关滑块/勾选标记等「实底上的前景」改深色，
							// 否则白字压亮紫底对比度不足
							colorTextLightSolid: isDark ? "#141414" : "#ffffff",
							colorWhite: isDark ? "#141414" : "#ffffff",
						},
						algorithm: isDark
							? antdTheme.darkAlgorithm
							: antdTheme.defaultAlgorithm,
					}}
				>
					<App message={{ duration: 5 }} notification={{ duration: 5 }}>
						<AntdStaticBridge />
						<ClientAuthProvider>
							{isStandalone ? (
								children
							) : (
								<PortalLayout siteName={siteName}>{children}</PortalLayout>
							)}
						</ClientAuthProvider>
					</App>
				</ConfigProvider>
			</PortalThemeContext.Provider>
		</StyleProvider>
	);
}
