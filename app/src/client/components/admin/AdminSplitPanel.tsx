/**
 * 管理端双栏（master-detail）骨架：左侧定宽列表 + 右侧内容
 *
 * 使用前提（见 admin-design skill §3.6）：左栏必须是**独立实体列表**或**常驻可见就有价值的
 * 分组概览**；单纯分类筛选用页头 Select。左栏与右侧表格采用同一套视觉逻辑——
 * 灰底标题行（与表头同色）+ 白底内容 + 同色边框，两者读作一对。
 * 左栏固定高度并吸顶，列表自身滚动：右栏内容（如不分页的长表）滚动时左栏不跟着滚走。
 * 右栏列宽预算按实宽下发（全宽 − 左栏宽 − 栏间距），见 table-budget。
 */
import { TableBudgetProvider } from "@fsdx/ui-spa/table";
import type {
	KeyboardEvent as ReactKeyboardEvent,
	ReactNode,
	PointerEvent as ReactPointerEvent,
} from "react";
import { useEffect, useRef, useState } from "react";
import { splitPanelBudget } from "./table-budget";

/** 左栏宽度档位：分组概览 180 / 实体列表 200 / 树形层级列表 280 */
export const SPLIT_PANEL_WIDTH = {
	narrow: 180,
	base: 200,
	wide: 280,
} as const;

/** 可拖拽调整时的宽度上下限（避免挤死右栏或吃掉整屏） */
const MIN_SIDE_WIDTH = 160;
const MAX_SIDE_WIDTH = 520;

/** 宽度钳制到允许区间 */
function clampWidth(value: number): number {
	return Math.min(MAX_SIDE_WIDTH, Math.max(MIN_SIDE_WIDTH, value));
}

/**
 * 左栏高度：内容区可视高度（视口 − 标题栏 − 内容区上下内边距 2.5rem）
 * 与吸顶配合，得到「页头之下、整屏高、内部滚动」的固定栏
 */
const SIDE_PANEL_HEIGHT = "calc(100vh - var(--admin-header-height) - 2.5rem)";

interface AdminSplitPanelProps {
	/** 左栏标题（如「配置分组」「字典类型」），与表格表头同色同高 */
	sideTitle: string;
	/** 左栏初始宽度（默认实体列表 200；传档位常量，传数字即自定义起点） */
	sideWidth?: number;
	/**
	 * 是否允许拖拽调整左栏宽度（默认关闭）
	 * 拖拽后右栏列宽预算按**实时宽度**重新下发，表格随之自适应
	 */
	/** 左栏内容（AdminSplitPanel.Item 列表） */
	side: ReactNode;
	/** 是否允许拖拽调整左栏宽度（默认关闭） */
	resizable?: boolean;
	/** 右栏内容（表格或详情） */
	children: ReactNode;
}

interface AdminSplitPanelItemProps {
	/** 主文案（名称） */
	primary: string;
	/** 次要文案（标识 / 说明），可选 */
	secondary?: string;
	/** 右侧辅助信息（如条目数），可选 */
	extra?: ReactNode;
	/** 行内操作（编辑 / 删除），被点时不触发选中 */
	actions?: ReactNode;
	/** 是否当前选中 */
	active?: boolean;
	onSelect?: () => void;
}

/**
 * 左栏列表项：整行可点，行内操作独立于选中
 * 交互态与侧边导航一致——悬停半透明底色、按下再压深一档、选中用左侧色条 + 主色文字；
 * 色条由 `border-l-transparent` 占位，切换态不引起内容位移；键盘聚焦有内描边
 */
export function AdminSplitPanelItem({
	primary,
	secondary,
	extra,
	actions,
	active,
	onSelect,
}: AdminSplitPanelItemProps) {
	return (
		<div
			className={`flex items-center gap-2 border-b border-l-[3px] border-divider py-2.5 pr-3 pl-3 transition-colors last:border-b-0 ${
				active
					? "border-l-primary bg-primary-bg"
					: "border-l-transparent hover:bg-accent/60 active:bg-accent"
			}`}
		>
			<button
				type="button"
				onClick={onSelect}
				className="min-w-0 flex-1 cursor-pointer text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
			>
				<span
					className={`block truncate text-sm ${
						active ? "font-semibold text-primary" : "text-foreground"
					}`}
				>
					{primary}
				</span>
				{secondary && (
					<span className="block truncate text-xs text-foreground-tertiary">
						{secondary}
					</span>
				)}
			</button>
			{extra !== undefined && (
				<span className="shrink-0 text-xs tabular-nums text-foreground-tertiary">
					{extra}
				</span>
			)}
			{actions && (
				<span className="flex shrink-0 items-center gap-0.5">{actions}</span>
			)}
		</div>
	);
}

export function AdminSplitPanel({
	sideTitle,
	sideWidth = SPLIT_PANEL_WIDTH.base,
	resizable = false,
	side,
	children,
}: AdminSplitPanelProps) {
	const [width, setWidth] = useState(sideWidth);
	const draggingRef = useRef(false);
	const dragStartRef = useRef({ x: 0, width: sideWidth });

	// 指针移动统一在挂载期监听，按下时只记录起点——避免每次拖拽重复绑定/解绑
	useEffect(() => {
		if (!resizable) return;
		const handleMove = (event: PointerEvent) => {
			if (!draggingRef.current) return;
			const { x, width: startWidth } = dragStartRef.current;
			setWidth(clampWidth(startWidth + (event.clientX - x)));
		};
		const handleUp = () => {
			if (!draggingRef.current) return;
			draggingRef.current = false;
			document.body.style.cursor = "";
			document.body.style.userSelect = "";
		};
		window.addEventListener("pointermove", handleMove);
		window.addEventListener("pointerup", handleUp);
		return () => {
			window.removeEventListener("pointermove", handleMove);
			window.removeEventListener("pointerup", handleUp);
		};
	}, [resizable]);

	const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		draggingRef.current = true;
		dragStartRef.current = { x: event.clientX, width };
		document.body.style.cursor = "col-resize";
		document.body.style.userSelect = "none";
	};

	/** 键盘等价操作：Tab 聚焦分隔条后 ←/→ 每次调 16px */
	const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
		if (event.key === "ArrowLeft") {
			event.preventDefault();
			setWidth((current) => clampWidth(current - 16));
		}
		if (event.key === "ArrowRight") {
			event.preventDefault();
			setWidth((current) => clampWidth(current + 16));
		}
	};

	return (
		<div className="flex items-start">
			<div
				className="sticky top-0 flex shrink-0 flex-col border border-border"
				style={{ width, height: SIDE_PANEL_HEIGHT }}
			>
				{/* 标题行与表格表头同色同高（14px/600 + 16px 内边距），两栏连成一条视觉带 */}
				<div className="flex shrink-0 items-center border-b border-border bg-background-secondary px-4 py-4 font-semibold text-foreground text-sm">
					{sideTitle}
				</div>
				{/* 列表超出固定高度时自身滚动，不推动右栏 */}
				<div className="min-h-0 flex-1 overflow-auto">{side}</div>
			</div>
			{resizable ? (
				// biome-ignore lint/a11y/useSemanticElements: 交互式分隔条（可拖拽 / 键盘调宽）属 separator 角色语义，<hr> 无法承载指针与键盘交互
				<div
					role="separator"
					aria-orientation="vertical"
					aria-label="调整左栏宽度"
					aria-valuenow={width}
					aria-valuemin={MIN_SIDE_WIDTH}
					aria-valuemax={MAX_SIDE_WIDTH}
					tabIndex={0}
					onPointerDown={handlePointerDown}
					onKeyDown={handleKeyDown}
					className="group mx-1.5 flex w-2 shrink-0 cursor-col-resize touch-none items-stretch justify-center focus-visible:outline-none"
					style={{ height: SIDE_PANEL_HEIGHT }}
				>
					<div className="w-px bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary" />
				</div>
			) : (
				<div className="w-5 shrink-0" aria-hidden />
			)}
			{/* 右栏宽度随左栏实时宽度变化，列宽预算按实宽下发（见 table-budget） */}
			<div className="min-w-0 flex-1">
				<TableBudgetProvider value={splitPanelBudget(width)}>
					{children}
				</TableBudgetProvider>
			</div>
		</div>
	);
}

AdminSplitPanel.Item = AdminSplitPanelItem;
