/**
 * 编排规则列表的列定义
 *
 * 列宽按 admin-design 的预算模型：每列显式 width；长文本列一律 ellipsis。
 */

import { actionsWidth, COLUMN_WIDTH, TableOperate } from "@fsdx/ui-spa/table";
import { Button, Space, Tag, Typography } from "antd";
import type { listApprovalChainsSFn } from "#/client/sfns/approval-manage.functions";
import { CHAIN_TRIGGER_OPTIONS } from "./ChainFormModal";

export type ChainRow = Awaited<
	ReturnType<typeof listApprovalChainsSFn>
>[number];

export interface ChainColumnsOptions {
	/** 目标表单 id → 名称（目标列展示用） */
	forms: ReadonlyArray<{ id: string; name: string }>;
	onEdit: (row: ChainRow) => void;
	onDelete: (row: ChainRow) => Promise<void>;
}

/** 编排规则列：名称 / 触发 / 目标 / 映射条数 / 启用 / 操作 */
export function chainColumns({ forms, onEdit, onDelete }: ChainColumnsOptions) {
	return [
		{
			title: "规则名称",
			dataIndex: "name",
			width: 220,
			ellipsis: true,
		},
		{
			title: "触发",
			key: "trigger",
			width: 220,
			render: (_: unknown, row: ChainRow) => (
				<Space size={4}>
					<Tag>{row.sourceSubjectType}</Tag>
					<Tag>
						{CHAIN_TRIGGER_OPTIONS.find(
							(option) => option.value === row.triggerResult,
						)?.label ?? row.triggerResult}
					</Tag>
				</Space>
			),
		},
		{
			title: "目标",
			key: "target",
			width: 260,
			ellipsis: true,
			render: (_: unknown, row: ChainRow) => (
				<Typography.Text ellipsis>
					{row.targetSubjectType}
					{row.targetSubjectId
						? ` · ${forms.find((item) => item.id === row.targetSubjectId)?.name ?? row.targetSubjectId}`
						: ""}
				</Typography.Text>
			),
		},
		{
			title: "字段映射",
			key: "mappings",
			width: 200,
			render: (_: unknown, row: ChainRow) => (
				<Typography.Text type="secondary">
					{row.action.mappings.length} 条
				</Typography.Text>
			),
		},
		{
			title: "启用",
			dataIndex: "isEnabled",
			width: COLUMN_WIDTH.status,
			render: (value: boolean) => (
				<Tag color={value ? "success" : "default"}>
					{value ? "启用" : "停用"}
				</Tag>
			),
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("编辑", "删除"),
			render: (_: unknown, row: ChainRow) => (
				<TableOperate>
					<TableOperate.Custom>
						<Button type="link" size="small" onClick={() => onEdit(row)}>
							编辑
						</Button>
					</TableOperate.Custom>
					<TableOperate.Delete
						recordName={row.name}
						onConfirm={() => onDelete(row)}
					/>
				</TableOperate>
			),
		},
	];
}
