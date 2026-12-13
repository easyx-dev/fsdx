/**
 * shadcn/ui DropdownMenu 组件（Radix 封装）
 * 用于把散落的入口聚合到一个触发按钮下，键盘与焦点管理由 Radix 负责
 */

import { cn } from "@fsdx/lib/cn";
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import type { ComponentProps, Ref } from "react";

const DropdownMenu = DropdownMenuPrimitive.Root;
const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
const DropdownMenuGroup = DropdownMenuPrimitive.Group;

function DropdownMenuContent({
	className,
	sideOffset = 6,
	ref,
	...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content> & {
	ref?: Ref<HTMLDivElement>;
}) {
	return (
		<DropdownMenuPrimitive.Portal>
			<DropdownMenuPrimitive.Content
				ref={ref}
				sideOffset={sideOffset}
				className={cn(
					"z-50 min-w-[10rem] overflow-hidden border border-border bg-popover p-1 text-popover-foreground shadow-md",
					className,
				)}
				{...props}
			/>
		</DropdownMenuPrimitive.Portal>
	);
}

function DropdownMenuItem({
	className,
	inset,
	ref,
	...props
}: ComponentProps<typeof DropdownMenuPrimitive.Item> & {
	inset?: boolean;
	ref?: Ref<HTMLDivElement>;
}) {
	return (
		<DropdownMenuPrimitive.Item
			ref={ref}
			className={cn(
				"relative flex cursor-pointer select-none items-center gap-2 px-2 py-1.5 text-sm text-foreground-secondary outline-none transition-colors focus:bg-accent focus:text-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
				inset && "pl-8",
				className,
			)}
			{...props}
		/>
	);
}

function DropdownMenuLabel({
	className,
	inset,
	ref,
	...props
}: ComponentProps<typeof DropdownMenuPrimitive.Label> & {
	inset?: boolean;
	ref?: Ref<HTMLDivElement>;
}) {
	return (
		<DropdownMenuPrimitive.Label
			ref={ref}
			className={cn("px-2 py-1.5 text-sm", inset && "pl-8", className)}
			{...props}
		/>
	);
}

function DropdownMenuSeparator({
	className,
	ref,
	...props
}: ComponentProps<typeof DropdownMenuPrimitive.Separator> & {
	ref?: Ref<HTMLDivElement>;
}) {
	return (
		<DropdownMenuPrimitive.Separator
			ref={ref}
			className={cn("-mx-1 my-1 h-px bg-divider", className)}
			{...props}
		/>
	);
}

export {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
};
