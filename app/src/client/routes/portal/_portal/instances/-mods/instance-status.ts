/**
 * 表单实例状态展示：门户「我的数据」列表与详情共用
 *
 * 审批相关状态与 form_engine_instance.status 一一对应，避免各处自行判断
 * 把「审批中/已退回」显示成「已提交」。
 */

import type { FormInstanceStatus } from "#/db/schema";

export const INSTANCE_STATUS_LABELS: Record<FormInstanceStatus, string> = {
	draft: "草稿",
	submitted: "已提交",
	approving: "审批中",
	returned: "退回修改",
	approved: "已通过",
	rejected: "已驳回",
	canceled: "已终止",
};

export const INSTANCE_STATUS_COLORS: Record<
	FormInstanceStatus,
	"default" | "processing" | "success" | "warning" | "error"
> = {
	draft: "default",
	submitted: "success",
	approving: "processing",
	returned: "warning",
	approved: "success",
	rejected: "error",
	canceled: "default",
};

/** 状态文案 + Tag 颜色 */
export function instanceStatusMeta(status: string): {
	label: string;
	color: "default" | "processing" | "success" | "warning" | "error";
} {
	const key = status as FormInstanceStatus;
	return {
		label: INSTANCE_STATUS_LABELS[key] ?? status,
		color: INSTANCE_STATUS_COLORS[key] ?? "default",
	};
}
