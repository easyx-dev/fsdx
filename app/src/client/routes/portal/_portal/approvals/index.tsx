/**
 * 门户「审批中心」：待我审批 / 我发起的 / 抄送我的 / 我已办
 *
 * 「待我审批」与「我的待办」同源（approval_task.status=pending），
 * 但提供单据维度视图，点进来直接带 taskId 定位处理条。
 */

import { ApprovalBatchResult } from "@fsdx/approval/antd";
import { message, modal } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Segmented, Space, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	decideApprovalTasksBatchSFn,
	listMyApprovalsSFn,
} from "#/client/sfns/approval.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { ApprovalBatchBar } from "./-mods/ApprovalBatchBar";
import { type ApprovalRow, myApprovalColumns } from "./-mods/myApprovalColumns";

export const Route = createFileRoute("/portal/_portal/approvals/")({
	loader: async () => listMyApprovalsSFn({ data: { tab: "pending" } }),
	component: PortalApprovalsPage,
});

type Tab = "pending" | "created" | "cc" | "done";

const TAB_LABELS: Array<{ value: Tab; label: string }> = [
	{ value: "pending", label: "待我审批" },
	{ value: "created", label: "我发起的" },
	{ value: "cc", label: "抄送我的" },
	{ value: "done", label: "我已办" },
];

function PortalApprovalsPage() {
	const initial = Route.useLoaderData();
	const [tab, setTab] = useState<Tab>("pending");
	const [rows, setRows] = useState<ApprovalRow[]>(initial);
	const [loading, setLoading] = useState(false);
	const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
	const [batchComment, setBatchComment] = useState("");
	const [batchSubmitting, setBatchSubmitting] = useState(false);

	const load = async (next: Tab): Promise<void> => {
		setLoading(true);
		const [result, err] = await sfnUnwrap(
			listMyApprovalsSFn({ data: { tab: next } }),
			{ error: "读取审批列表失败" },
		);
		setLoading(false);
		if (err || !result) return;
		setRows(result);
		setSelectedKeys([]);
	};

	// 仅「待我审批」支持批量：其它 tab 的行没有待处理任务
	const batchCandidates = rows.filter(
		(row) => row.pendingTaskId && selectedKeys.includes(row.id),
	);

	const runBatch = async (action: "approve" | "reject"): Promise<void> => {
		if (batchCandidates.length === 0) return;
		if (action === "reject" && !batchComment.trim()) {
			message.warning("批量驳回需要填写意见");
			return;
		}
		setBatchSubmitting(true);
		const [results, err] = await sfnUnwrap(
			decideApprovalTasksBatchSFn({
				data: {
					taskIds: batchCandidates.map((row) => row.pendingTaskId as string),
					action,
					comment: batchComment.trim() || undefined,
				},
			}),
			{ error: "批量处理失败" },
		);
		setBatchSubmitting(false);
		if (err || !results) return;
		const failed = results.filter((item) => !item.ok);
		const labels = Object.fromEntries(
			batchCandidates.map((row) => [
				row.pendingTaskId as string,
				row.subjectTitle,
			]),
		);
		if (failed.length === 0) {
			message.success(`已处理 ${results.length} 条`);
		} else {
			modal.warning({
				title: "批量处理结果",
				content: <ApprovalBatchResult results={results} labels={labels} />,
			});
		}
		setBatchComment("");
		await load(tab);
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<Typography.Title level={4} className="!mb-0">
						审批中心
					</Typography.Title>
					<Segmented
						options={TAB_LABELS}
						value={tab}
						onChange={(value) => {
							const next = value as Tab;
							setTab(next);
							void load(next);
						}}
					/>
				</div>
				{tab === "pending" ? (
					<ApprovalBatchBar
						selectedCount={batchCandidates.length}
						comment={batchComment}
						onCommentChange={setBatchComment}
						submitting={batchSubmitting}
						disabled={batchCandidates.length === 0 || loading}
						onApprove={() => void runBatch("approve")}
						onReject={() => void runBatch("reject")}
					/>
				) : null}
				<ProTable<ApprovalRow>
					rowKey="id"
					loading={loading}
					dataSource={rows}
					pagination={false}
					rowSelection={
						tab === "pending"
							? {
									selectedRowKeys: selectedKeys,
									onChange: (keys) => setSelectedKeys(keys as string[]),
									getCheckboxProps: (record) => ({
										disabled: !record.pendingTaskId,
									}),
								}
							: undefined
					}
					columns={myApprovalColumns(tab === "pending")}
				/>
			</Space>
		</PortalPage>
	);
}
