/**
 * 门户页面容器：统一页面外边距，需要自定义布局的页面用 noPadding 关闭
 *
 * 默认为内容区四周留 24px；设计器/全屏工作台传 noPadding，再由页面自行控制间距，
 * 也可直接传 style 覆盖（style 在 padding 之后合并，优先生效）。
 */
import type { CSSProperties, ReactNode } from "react";

export interface PortalPageProps {
	children: ReactNode;
	/** 关闭默认 24px 内边距（设计器、全屏工作台等） */
	noPadding?: boolean;
	/** 额外样式：可覆盖 padding / height 等 */
	style?: CSSProperties;
	className?: string;
}

export function PortalPage({
	children,
	noPadding,
	style,
	className,
}: PortalPageProps) {
	return (
		<div
			className={className}
			style={{
				width: "100%",
				padding: noPadding ? 0 : 24,
				...style,
			}}
		>
			{children}
		</div>
	);
}
