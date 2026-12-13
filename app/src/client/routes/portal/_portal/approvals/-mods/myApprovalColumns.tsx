/**
 * 审批中心列表的列定义
 *
 *「当前节点」只在「待我审批」Tab 有意义（其它 Tab 的行没有待处理任务），
 * 因此按 usePendingLayout 决定是否插入该列。
 */

import { ApprovalStatusTag } from "@fsdx/approval/antd";
import { COLUMN_WIDTH } from "@fsdx/ui-spa/table";
import { Link } from "@tanstack/react-router";
import { Tag } from "antd";
import type { listMyApprovalsSFn } from "#/client/sfns/approval.functions";

export type ApprovalRow = Awaited<
	ReturnType<typeof listMyApprovalsSFn>
>[number];

/** 审批中心列：单据 / （待我审批时）当前节点 / 状态 / 提交时间 / 最近更新 */
export function myApprovalColumns(withPendingNode: boolean) {
	return [
		{
			title: "单据",
			dataIndex: "subjectTitle",
			width: 340,
			ellipsis: true,
			render: (_: unknown, record: ApprovalRow) => (
				<Link
					to="/portal/approvals/$instanceId"
					params={{ instanceId: record.id }}
					search={record.pendingTaskId ? { task: record.pendingTaskId } : {}}
				>
					{record.subjectTitle}
				</Link>
			),
		},
		...(withPendingNode
			? [
					{
						title: "当前节点",
						dataIndex: "currentNodeName",
						width: 180,
						ellipsis: true,
						render: (value: string | null) =>
							value ? <Tag>{value}</Tag> : "—",
					},
				]
			: []),
		{
			title: "状态",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (_: unknown, record: ApprovalRow) => (
				<ApprovalStatusTag status={record.status} result={record.result} />
			),
		},
		{
			title: "提交时间",
			dataIndex: "createdAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute" as const,
		},
		{
			title: "最近更新",
			dataIndex: "updatedAt",
			width: COLUMN_WIDTH.time,
			elastic: true,
			valueType: "dateTimeMinute" as const,
		},
	];
}
