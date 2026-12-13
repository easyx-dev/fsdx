/**
 * 全量审批实例（审批管理员）：筛选、查看与强制终止
 */

import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Input, Select, Space, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	cancelApprovalInstanceSFn,
	listApprovalInstancesSFn,
	resumeApprovalInstanceSFn,
	suspendApprovalInstanceSFn,
} from "#/client/sfns/approval-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { InstanceActionModal } from "./-mods/InstanceActionModal";
import { type InstanceRow, instanceColumns } from "./-mods/instanceColumns";

export const Route = createFileRoute(
	"/portal/_portal/manage/approval/instances",
)({
	loader: async () =>
		listApprovalInstancesSFn({ data: { page: 1, pageSize: 20 } }),
	component: ApprovalInstancesPage,
});

/** 结果筛选取值取自 SFn 入参 schema，避免与查询契约漂移 */
type InstanceResultFilter = NonNullable<
	Parameters<typeof listApprovalInstancesSFn>[0]
>["data"]["result"];

const RESULT_OPTIONS: Array<{ value: InstanceResultFilter; label: string }> = [
	{ value: "approved", label: "已通过" },
	{ value: "rejected", label: "已驳回" },
	{ value: "returned", label: "已退回" },
	{ value: "withdrawn", label: "已撤回" },
	{ value: "canceled", label: "已终止" },
];

function ApprovalInstancesPage() {
	const initial = Route.useLoaderData();
	const [rows, setRows] = useState<InstanceRow[]>(initial.records);
	const [total, setTotal] = useState(initial.total);
	const [status, setStatus] = useState<
		"running" | "suspended" | "finished" | undefined
	>();
	const [result, setResult] = useState<InstanceResultFilter | undefined>();
	const [keyword, setKeyword] = useState("");
	/** 弹窗目标：终止与挂起共用一套原因输入 */
	const [actionTarget, setActionTarget] = useState<{
		row: InstanceRow;
		mode: "cancel" | "suspend";
	} | null>(null);
	const [reason, setReason] = useState("");
	const [submitting, setSubmitting] = useState(false);

	const load = async (): Promise<void> => {
		const [data] = await sfnUnwrap(
			listApprovalInstancesSFn({
				data: {
					page: 1,
					pageSize: 20,
					status,
					result,
					keyword: keyword.trim() || undefined,
				},
			}),
			{ error: "读取审批实例失败" },
		);
		if (!data) return;
		setRows(data.records);
		setTotal(data.total);
	};

	/** 恢复：无附加信息，直接执行 */
	const resume = async (row: InstanceRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			resumeApprovalInstanceSFn({ data: { instanceId: row.instance.id } }),
			{ error: "恢复失败" },
		);
		if (err) return;
		message.success("已恢复");
		await load();
	};

	/** 弹窗提交：终止与挂起共用（两者都需要填写原因） */
	const submitAction = async (): Promise<void> => {
		if (!actionTarget || !reason.trim()) return;
		setSubmitting(true);
		const [, err] = await sfnUnwrap(
			actionTarget.mode === "suspend"
				? suspendApprovalInstanceSFn({
						data: {
							instanceId: actionTarget.row.instance.id,
							reason: reason.trim(),
						},
					})
				: cancelApprovalInstanceSFn({
						data: {
							instanceId: actionTarget.row.instance.id,
							reason: reason.trim(),
						},
					}),
			{ error: actionTarget.mode === "suspend" ? "挂起失败" : "终止失败" },
		);
		setSubmitting(false);
		if (err) return;
		message.success(actionTarget.mode === "suspend" ? "已挂起" : "已终止");
		setActionTarget(null);
		setReason("");
		await load();
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<Typography.Title level={4} className="!mb-0">
						审批实例
					</Typography.Title>
					<Space size={8} wrap>
						<Input
							allowClear
							placeholder="单据标题 / 主体 id"
							style={{ width: 220 }}
							value={keyword}
							onChange={(event) => setKeyword(event.target.value)}
							onPressEnter={() => void load()}
						/>
						<Select
							allowClear
							placeholder="状态"
							style={{ width: 120 }}
							value={status}
							options={[
								{ value: "running", label: "审批中" },
								{ value: "suspended", label: "已挂起" },
								{ value: "finished", label: "已结束" },
							]}
							onChange={(value) => setStatus(value)}
						/>
						<Select
							allowClear
							placeholder="结果"
							style={{ width: 140 }}
							value={result}
							options={RESULT_OPTIONS}
							onChange={(value) => setResult(value)}
						/>
						<Button onClick={() => void load()}>查询</Button>
					</Space>
				</div>

				<ProTable<InstanceRow>
					rowKey={(row) => row.instance.id}
					dataSource={rows}
					pagination={{ total, pageSize: 20, current: 1 }}
					columns={instanceColumns({
						onSuspend: (row) => {
							setReason("");
							setActionTarget({ row, mode: "suspend" });
						},
						onCancel: (row) => {
							setReason("");
							setActionTarget({ row, mode: "cancel" });
						},
						onResume: (row) => void resume(row),
					})}
				/>
			</Space>

			<InstanceActionModal
				mode={actionTarget?.mode ?? null}
				submitting={submitting}
				reason={reason}
				onReasonChange={setReason}
				onCancel={() => setActionTarget(null)}
				onSubmit={() => void submitAction()}
			/>
		</PortalPage>
	);
}
