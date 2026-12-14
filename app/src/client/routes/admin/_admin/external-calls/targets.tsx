/**
 * 外部系统档案页：一个外部系统一行的策略配置（超时 / 重试 / 采集 / 告警）
 */
import { PlusOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Button } from "antd";
import { useState } from "react";
import { AdminListPage, useAdminAuth } from "#/client/components/admin";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type { ExternalTargetUpsertInput } from "#/services/external-call/external-call.schemas";
import { sfnUnwrap } from "#/utils/sfn-error";
import {
	type ExternalTargetRow,
	externalTargetColumns,
} from "./-mods/external-call.columns";
import {
	deleteExternalTargetSFn,
	getExternalTargetListSFn,
	saveExternalTargetSFn,
} from "./-mods/external-calls.functions";
import { TargetFormModal } from "./-mods/TargetFormModal";

export const Route = createFileRoute("/admin/_admin/external-calls/targets")({
	component: ExternalTargetsPage,
	loader: async () => getExternalTargetListSFn(),
});

function ExternalTargetsPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [records, setRecords] = useState<ExternalTargetRow[]>(
		initial.records as ExternalTargetRow[],
	);
	const [editing, setEditing] = useState<ExternalTargetRow | null>(null);
	const [modalOpen, setModalOpen] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const canConfig = hasPermission(ADMIN_PERMISSIONS.EXTERNAL_CALL_CONFIG);

	const reload = async () => {
		const [result] = await sfnUnwrap(getExternalTargetListSFn(), {
			error: "加载外部系统失败",
		});
		if (result) setRecords(result.records as ExternalTargetRow[]);
	};

	const handleSubmit = async (values: ExternalTargetUpsertInput) => {
		setSubmitting(true);
		const [result] = await sfnUnwrap(saveExternalTargetSFn({ data: values }), {
			error: "保存外部系统失败",
		});
		setSubmitting(false);
		if (!result) return;
		message.success("已保存，策略缓存同步失效");
		setModalOpen(false);
		await reload();
	};

	const handleDelete = async (record: ExternalTargetRow) => {
		const [result] = await sfnUnwrap(
			deleteExternalTargetSFn({ data: { id: record.id } }),
			{ error: "删除外部系统失败" },
		);
		if (!result) return;
		message.success("已删除");
		await reload();
	};

	return (
		<AdminListPage
			title="外部系统"
			description="每个外部系统一份策略档案：超时、重试、采集级别与失败告警；未登记的系统按默认策略记录"
			extra={
				<Button
					type="primary"
					icon={<PlusOutlined />}
					disabled={!canConfig}
					title={canConfig ? undefined : "无『管理外部系统』权限"}
					onClick={() => {
						setEditing(null);
						setModalOpen(true);
					}}
				>
					新建外部系统
				</Button>
			}
		>
			<ProTable
				dataSource={records}
				columns={externalTargetColumns({
					onEdit: (record) => {
						setEditing(record);
						setModalOpen(true);
					},
					onDelete: handleDelete,
					permissions: { config: canConfig },
				})}
				rowKey="id"
				pagination={false}
				locale={{ emptyText: "暂无外部系统档案" }}
			/>
			<TargetFormModal
				open={modalOpen}
				record={editing}
				submitting={submitting}
				onSubmit={(values) => void handleSubmit(values)}
				onClose={() => setModalOpen(false)}
			/>
		</AdminListPage>
	);
}
