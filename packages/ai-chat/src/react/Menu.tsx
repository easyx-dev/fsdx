/**
 * 输入框上方的快捷菜单（自定义浮层，不使用 antd Popover / Dropdown）
 *
 * 由触发按钮所在容器（需 `position: relative`）向上锚定，支持分组标题、
 * 描述、选中标记与警告色；点击外部或按 Esc 关闭。
 */

import { CheckOutlined } from "@ant-design/icons";
import { Button, Typography, theme } from "antd";
import { type ReactNode, useEffect, useRef } from "react";

export interface ChatPanelMenuItem {
	key: string;
	label: string;
	description?: string;
	icon?: ReactNode;
	/** 分组标题：相邻同组项渲染在同一分组下 */
	group?: string;
	/** 选中项右侧显示对勾 */
	selected?: boolean;
	/** 文字使用警告色（有风险的操作） */
	warning?: boolean;
}

export interface ChatPanelMenuProps {
	open: boolean;
	items: readonly ChatPanelMenuItem[];
	onSelect: (key: string) => void;
	onClose: () => void;
	/** 相对父容器左 / 右对齐，默认左对齐 */
	align?: "left" | "right";
	/** 水平偏移（与父容器内边距对齐），默认 0 */
	offsetX?: number;
	/** 与父容器同宽（左右按 offsetX 内缩），用于与输入框宽度对齐 */
	stretch?: boolean;
	/** 菜单底边相对父容器顶部的间距（负数可贴近输入框），默认 8 */
	offsetY?: number;
	width?: number;
	/** 底部提示（如触发方式说明） */
	footer?: ReactNode;
}

export function ChatPanelMenu(props: ChatPanelMenuProps) {
	const { token } = theme.useToken();
	const menuRef = useRef<HTMLDivElement | null>(null);
	const { open, onClose } = props;

	useEffect(() => {
		if (!open) return;
		const handlePointerDown = (event: MouseEvent) => {
			if (menuRef.current?.contains(event.target as Node)) return;
			onClose();
		};
		const handleKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		// 延迟绑定，避免触发按钮的同一次点击立刻关闭菜单
		const timer = setTimeout(() => {
			document.addEventListener("pointerdown", handlePointerDown);
			document.addEventListener("keydown", handleKeyDown);
		}, 0);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("pointerdown", handlePointerDown);
			document.removeEventListener("keydown", handleKeyDown);
		};
	}, [open, onClose]);

	if (!open) return null;

	const groups: Array<{ title?: string; items: ChatPanelMenuItem[] }> = [];
	for (const item of props.items) {
		const last = groups.at(-1);
		if (!last || last.title !== item.group) {
			groups.push({ title: item.group, items: [item] });
		} else {
			last.items.push(item);
		}
	}

	return (
		<div
			ref={menuRef}
			style={{
				position: "absolute",
				...(props.stretch
					? { left: props.offsetX ?? 0, right: props.offsetX ?? 0 }
					: props.align === "right"
						? { right: props.offsetX ?? 0 }
						: { left: props.offsetX ?? 0 }),
				bottom: `calc(100% + ${props.offsetY ?? 8}px)`,
				zIndex: 30,
				...(props.stretch ? {} : { width: props.width ?? 340 }),
				maxHeight: 420,
				overflowY: "auto",
				background: token.colorBgElevated,
				border: `1px solid ${token.colorBorderSecondary}`,
				boxShadow: token.boxShadowSecondary,
				padding: 6,
			}}
		>
			{groups.map((group, index) => (
				<div key={group.title ?? index}>
					{group.title && (
						<Typography.Text
							type="secondary"
							style={{ fontSize: 11, display: "block", padding: "4px 8px" }}
						>
							{group.title}
						</Typography.Text>
					)}
					{group.items.map((item) => (
						<Button
							key={item.key}
							type="text"
							block
							data-testid={`ai-chat-menu-item-${item.key}`}
							onClick={() => props.onSelect(item.key)}
							style={{
								height: "auto",
								padding: "7px 8px",
								display: "flex",
								alignItems: "center",
								gap: 10,
								justifyContent: "flex-start",
								textAlign: "left",
							}}
						>
							<span
								style={{
									display: "inline-flex",
									width: 18,
									justifyContent: "center",
									color: item.warning
										? token.colorWarning
										: token.colorTextSecondary,
								}}
							>
								{item.icon}
							</span>
							<span
								style={{
									display: "flex",
									alignItems: "baseline",
									gap: 8,
									minWidth: 0,
									flex: 1,
								}}
							>
								<span
									style={{
										fontSize: 13,
										whiteSpace: "nowrap",
										color: item.warning ? token.colorWarning : token.colorText,
									}}
								>
									{item.label}
								</span>
								{item.description && (
									<span
										style={{
											fontSize: 11,
											color: token.colorTextTertiary,
											overflow: "hidden",
											textOverflow: "ellipsis",
											whiteSpace: "nowrap",
											flex: 1,
											minWidth: 0,
										}}
									>
										{item.description}
									</span>
								)}
							</span>
							{item.selected && (
								<CheckOutlined
									style={{ fontSize: 12, color: token.colorPrimary }}
								/>
							)}
						</Button>
					))}
				</div>
			))}
			{props.footer && (
				<Typography.Text
					type="secondary"
					style={{ fontSize: 11, display: "block", padding: "4px 8px" }}
				>
					{props.footer}
				</Typography.Text>
			)}
		</div>
	);
}
