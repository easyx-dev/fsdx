/**
 * 数据范围展示配置：表单选项与列表标签共用一份文案
 */

import type { StatusTagOption } from "@fsdx/ui-spa/table";
import type { DataScopeKind } from "#/db/schema";

/** 编辑弹窗的数据范围下拉 */
export const DATA_SCOPE_OPTIONS: Array<{
	value: DataScopeKind;
	label: string;
}> = [
	{ value: "all", label: "全部数据（不限制）" },
	{ value: "self", label: "仅本人（提交或负责）" },
	{ value: "dept", label: "本部门" },
	{ value: "dept_and_children", label: "本部门及下级" },
	{ value: "custom_depts", label: "指定部门" },
];

/** 列表标签：仅「全部数据」用信息色点出最宽范围，其余保持中性 */
export const DATA_SCOPE_STATUS: Record<DataScopeKind, StatusTagOption> = {
	all: { label: "全部数据", tone: "info" },
	self: { label: "仅本人" },
	dept: { label: "本部门" },
	dept_and_children: { label: "本部门及下级" },
	custom_depts: { label: "指定部门" },
};
