/**
 * 门户主题 Context：亮/暗/跟随系统三态 + 是否暗色
 * 复用前台主题预设（CLIENT_THEME），与前台共享同一份明暗偏好
 */
import type { ThemeMode } from "@fsdx/ui-ssr/theme";
import { createContext, useContext } from "react";

/** 门户主题 Context 值 */
interface PortalThemeContextType {
	mode: ThemeMode;
	setMode: (mode: ThemeMode) => void;
	/** 当前是否为暗色（水合完成前为 false） */
	isDark: boolean;
}

export const PortalThemeContext = createContext<
	PortalThemeContextType | undefined
>(undefined);

/** 获取门户主题状态，必须在 PortalProvider 内使用 */
export function usePortalTheme(): PortalThemeContextType {
	const ctx = useContext(PortalThemeContext);
	if (!ctx) throw new Error("usePortalTheme 必须在 PortalProvider 内使用");
	return ctx;
}
