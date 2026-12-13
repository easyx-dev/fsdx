/**
 * 三端栅格解析：桌面 / 平板 / 手机
 *
 * DSL 的 span 是桌面宽度；平板与手机有显式覆盖时用覆盖值，
 * 否则按「平板 12（桌面整行的保持 24）、手机整行 24」收缩，
 * 保证窄屏默认纵向堆叠、不会把三列字段挤成 1/3 屏。
 */

import type { FormField } from "./form.types";

/** 设备形态（仅影响布局解析，不参与持久化） */
export type LayoutDevice = "desktop" | "tablet" | "mobile";

/** 栅格总列数（DSL 固定 24 栅格） */
export const GRID_COLUMNS = 24;

/** clamp 到 1..24 */
function clampSpan(value: number): number {
	return Math.max(1, Math.min(GRID_COLUMNS, Math.trunc(value)));
}

/**
 * 解析字段在指定设备下的栅格宽度
 * @param field 字段
 * @param columns 未指定 span 时的桌面默认宽度（schema.layout.columns）
 * @param device 设备形态
 */
export function resolveSpan(
	field: Pick<FormField, "span" | "spanTablet" | "spanMobile">,
	columns = GRID_COLUMNS,
	device: LayoutDevice = "desktop",
): number {
	if (device === "mobile") return clampSpan(field.spanMobile ?? GRID_COLUMNS);
	if (device === "tablet") {
		const desktop = field.span ?? columns;
		return clampSpan(field.spanTablet ?? (desktop <= 12 ? 12 : GRID_COLUMNS));
	}
	return clampSpan(field.span ?? columns);
}

/** 容器类字段（分组/子表单/分割线）始终整行 */
export function isFullWidthType(type: FormField["type"]): boolean {
	return type === "group" || type === "subform" || type === "divider";
}
