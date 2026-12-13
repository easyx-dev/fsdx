/**
 * 意见模板列表的列定义
 *
 * 「启用」用 Switch 就地切换（单字段 SFn），操作列走 TableOperate。
 */

import { actionsWidth, COLUMN_WIDTH, TableOperate } from "@fsdx/ui-spa/table";
import { Button, Space, Switch, Tag } from "antd";
import type { listApprovalCommentTemplatesAdminSFn } from "#/client/sfns/approval-manage.functions";
import { COMMENT_ACTION_LABELS } from "./CommentTemplateModal";

export type TemplateRow = Awaited<
	ReturnType<typeof listApprovalCommentTemplatesAdminSFn>
>[number];

export interface CommentTemplateColumnsOptions {
	onEdit: (row: TemplateRow) => void;
	onDelete: (row: TemplateRow) => Promise<void>;
	onToggleStatus: (row: TemplateRow, enabled: boolean) => void;
}

/** 意见模板列：正文 / 适用动作 / 启用 / 操作 */
export function commentTemplateColumns({
	onEdit,
	onDelete,
	onToggleStatus,
}: CommentTemplateColumnsOptions) {
	return [
		{
			title: "意见正文",
			dataIndex: "text",
			width: 360,
			ellipsis: true,
			elastic: true,
		},
		{
			title: "适用动作",
			key: "actions",
			width: 220,
			render: (_: unknown, row: TemplateRow) =>
				row.actions.length === 0 ? (
					<Tag>全部</Tag>
				) : (
					<Space size={4}>
						{row.actions.map((action) => (
							<Tag key={action}>{COMMENT_ACTION_LABELS[action]}</Tag>
						))}
					</Space>
				),
		},
		{
			title: "启用",
			dataIndex: "status",
			width: COLUMN_WIDTH.status,
			render: (_: unknown, row: TemplateRow) => (
				<Switch
					size="small"
					checked={row.status === "active"}
					onChange={(checked) => onToggleStatus(row, checked)}
				/>
			),
		},
		{
			title: "操作",
			key: "actions-col",
			width: actionsWidth("编辑", "删除"),
			render: (_: unknown, row: TemplateRow) => (
				<TableOperate>
					<TableOperate.Custom>
						<Button type="link" size="small" onClick={() => onEdit(row)}>
							编辑
						</Button>
					</TableOperate.Custom>
					<TableOperate.Delete
						recordName={row.text}
						onConfirm={() => onDelete(row)}
					/>
				</TableOperate>
			),
		},
	];
}
