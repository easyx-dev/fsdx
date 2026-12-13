/**
 * 审批状态标签：实例状态 + 结束原因
 */

import { Tag } from "antd";
import type { ApprovalInstanceResult, ApprovalInstanceStatus } from "../schema";
import { RESULT_LABELS } from "./types";

/** 状态颜色映射：走 antd 语义色，不硬编码色值 */
const RESULT_COLORS: Record<ApprovalInstanceResult, string> = {
	approved: "success",
	rejected: "error",
	returned: "warning",
	withdrawn: "default",
	canceled: "default",
};

export interface ApprovalStatusTagProps {
	status: ApprovalInstanceStatus;
	result?: ApprovalInstanceResult | null;
}

export function ApprovalStatusTag({ status, result }: ApprovalStatusTagProps) {
	if (status === "suspended") {
		return <Tag color="warning">已挂起</Tag>;
	}
	if (status === "running") {
		return <Tag color="processing">审批中</Tag>;
	}
	// 已结束但没有结果（历史异常数据）：给中性文案，不要回落成「审批中」误导处理人
	if (!result) {
		return <Tag>已结束</Tag>;
	}
	return <Tag color={RESULT_COLORS[result]}>{RESULT_LABELS[result]}</Tag>;
}
