/**
 * 门户「我的数据」：仅本人提交/代填的记录（含草稿），可查看、续填草稿
 */
import { EditOutlined, EyeOutlined } from "@ant-design/icons";
import {
	actionsWidth,
	COLUMN_WIDTH,
	ProTable,
	TableOperate,
} from "@fsdx/ui-spa/table";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Button, Space, Tag, Typography } from "antd";
import { useCallback, useEffect, useState } from "react";
import { listPortalInstancesSFn } from "#/client/sfns/form-engine-portal.functions";
import type { FormInstanceStatus } from "#/db/schema";
import { sfnUnwrap } from "#/utils/sfn-error";

const PAGE_SIZE = 20;

import { PortalPage } from "#/client/components/portal";
import { instanceStatusMeta } from "./-mods/instance-status";
export const Route = createFileRoute("/portal/_portal/instances/")({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async () =>
		listPortalInstancesSFn({ data: { page: 1, pageSize: PAGE_SIZE } }),
	component: PortalInstancesPage,
});

interface PortalInstanceRow {
	id: string;
	definitionId: string;
	definitionName: string;
	title: string;
	status: FormInstanceStatus;
	submittedAt: string | Date | null;
	updatedAt: string | Date;
}

function PortalInstancesPage() {
	const initial = Route.useLoaderData() as {
		records: PortalInstanceRow[];
		total: number;
	};
	const [rows, setRows] = useState<PortalInstanceRow[]>(initial.records);
	const [total, setTotal] = useState(initial.total);
	const [page, setPage] = useState(1);
	const [loading, setLoading] = useState(false);

	const load = useCallback(async (nextPage: number) => {
		setLoading(true);
		const [result, err] = await sfnUnwrap(
			listPortalInstancesSFn({
				data: { page: nextPage, pageSize: PAGE_SIZE },
			}),
			{ error: "读取数据失败" },
		);
		setLoading(false);
		if (err || !result) return;
		setRows(result.records as PortalInstanceRow[]);
		setTotal(result.total);
	}, []);

	useEffect(() => {
		if (page === 1) return;
		void load(page);
	}, [page, load]);

	const columns = [
		{
			title: "表单",
			dataIndex: "definitionName",
			key: "definitionName",
			width: 180,
			ellipsis: true,
		},
		{
			title: "标题",
			dataIndex: "title",
			key: "title",
			width: 340,
			ellipsis: true,
			elastic: true,
		},
		{
			title: "状态",
			dataIndex: "status",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (status: PortalInstanceRow["status"]) => {
				const meta = instanceStatusMeta(status);
				return <Tag color={meta.color}>{meta.label}</Tag>;
			},
		},
		{
			title: "提交时间",
			dataIndex: "submittedAt",
			key: "submittedAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute" as const,
			emptyText: "—",
		},
		{
			title: "操作",
			key: "actions",
			width: actionsWidth("查看", "继续填写"),
			render: (_: unknown, record: unknown) => {
				const row = record as PortalInstanceRow;
				return (
					<TableOperate>
						<TableOperate.Link
							to="/portal/instances/$id"
							params={{ id: row.id }}
							icon={<EyeOutlined />}
						>
							查看
						</TableOperate.Link>
						{row.status === "draft" && (
							<TableOperate.Custom>
								<Link
									to="/portal/form-engine/$id"
									params={{ id: row.definitionId }}
									search={{ instance: row.id }}
								>
									<Button type="link" size="small" icon={<EditOutlined />}>
										继续填写
									</Button>
								</Link>
							</TableOperate.Custom>
						)}
					</TableOperate>
				);
			},
		},
	];

	return (
		<PortalPage>
			<Space orientation="vertical" size={16} style={{ width: "100%" }}>
				<div>
					<Typography.Title level={4} style={{ marginBottom: 4 }}>
						我的数据
					</Typography.Title>
					<Typography.Text type="secondary">
						本人提交或暂存的记录；草稿可继续填写后提交
					</Typography.Text>
				</div>
				<ProTable
					dataSource={rows}
					columns={columns}
					rowKey="id"
					loading={loading}
					locale={{ emptyText: "暂无记录" }}
					pagination={{
						current: page,
						pageSize: PAGE_SIZE,
						total,
						showSizeChanger: false,
						onChange: (nextPage) => setPage(nextPage),
					}}
				/>
			</Space>
		</PortalPage>
	);
}
