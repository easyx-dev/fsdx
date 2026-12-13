/**
 * 审批实例列表的列定义（管理端全量视图）
 *
 * 状态列用 ApprovalStatusTag 统一口径；操作列按当前状态给「挂起 / 恢复」与「终止」。
 */

import { ApprovalStatusTag } from "@fsdx/approval/antd";
import { actionsWidth, COLUMN_WIDTH, TableOperate } from "@fsdx/ui-spa/table";
import { Link } from "@tanstack/react-router";
import { Button } from "antd";
import type { listApprovalInstancesSFn } from "#/client/sfns/approval-manage.functions";
import type { InstanceActionMode } from "./InstanceActionModal";

export type InstanceRow = Awaited<
	ReturnType<typeof listApprovalInstancesSFn>
>["records"][number];

export interface InstanceColumnsOptions {
	onSuspend: (row: InstanceRow) => void;
	onCancel: (row: InstanceRow) => void;
	onResume: (row: InstanceRow) => void;
}

/** 实例列：单据 / 流程 / 状态 / 轮次 / 提交时间 / 操作 */
export function instanceColumns({
	onSuspend,
	onCancel,
	onResume,
}: InstanceColumnsOptions) {
	return [
		{
			title: "单据",
			key: "title",
			width: 340,
			ellipsis: true,
			render: (_: unknown, row: InstanceRow) => (
				<Link
					to="/portal/approvals/$instanceId"
					params={{ instanceId: row.instance.id }}
					search={{}}
				>
					{row.instance.subjectTitle}
				</Link>
			),
		},
		{
			title: "流程",
			dataIndex: "flowName",
			width: 200,
			ellipsis: true,
		},
		{
			title: "状态",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (_: unknown, row: InstanceRow) => (
				<ApprovalStatusTag
					status={row.instance.status}
					result={row.instance.result}
				/>
			),
		},
		{
			title: "轮次",
			key: "round",
			width: 80,
			render: (_: unknown, row: InstanceRow) => row.instance.round,
		},
		{
			title: "提交时间",
			// 嵌套字段直接交给 ProTable 的日期编码器，不再手写渲染
			dataIndex: ["instance", "submittedAt"],
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute" as const,
			elastic: true,
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("挂起", "终止"),
			render: (_: unknown, row: InstanceRow) => (
				<TableOperate>
					<TableOperate.Custom>
						<Button
							type="link"
							size="small"
							disabled={
								row.instance.status !== "running" &&
								row.instance.status !== "suspended"
							}
							onClick={() =>
								row.instance.status === "suspended"
									? onResume(row)
									: onSuspend(row)
							}
						>
							{row.instance.status === "suspended" ? "恢复" : "挂起"}
						</Button>
					</TableOperate.Custom>
					<TableOperate.Custom>
						<Button
							type="link"
							size="small"
							danger
							disabled={row.instance.status !== "running"}
							onClick={() => onCancel(row)}
						>
							终止
						</Button>
					</TableOperate.Custom>
				</TableOperate>
			),
		},
	];
}

/** 操作列触发的处置方式（供调用方复用同一套弹窗状态） */
export type { InstanceActionMode };
