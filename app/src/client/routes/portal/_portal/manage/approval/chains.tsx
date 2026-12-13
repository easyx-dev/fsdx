/**
 * 跨表单编排：源单据终态后自动发起目标单据
 *
 * 规则只做「触发条件 + 目标 + 字段映射」三件事；目标单据由目标主体的创建能力生成
 * （当前为表单），因此编排出来的单据与手工提交完全同构。
 */

import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Form, Space, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	deleteApprovalChainSFn,
	listApprovalChainsSFn,
	upsertApprovalChainSFn,
} from "#/client/sfns/approval-manage.functions";
import { listPortalFormsSFn } from "#/client/sfns/form-engine-portal.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { type ChainForm, ChainFormModal } from "./-mods/ChainFormModal";
import { type ChainRow, chainColumns } from "./-mods/chainColumns";

export const Route = createFileRoute("/portal/_portal/manage/approval/chains")({
	loader: async () => {
		const [chains, forms] = await Promise.all([
			listApprovalChainsSFn(),
			listPortalFormsSFn({ data: {} }),
		]);
		return { chains, forms };
	},
	component: ApprovalChainsPage,
});

function ApprovalChainsPage() {
	const data = Route.useLoaderData();
	const [rows, setRows] = useState<ChainRow[]>(data.chains);
	const [open, setOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [form] = Form.useForm<ChainForm>();

	const reload = async (): Promise<void> => {
		const [result, err] = await sfnUnwrap(listApprovalChainsSFn(), {
			error: "读取编排规则失败",
		});
		if (err || !result) return;
		setRows(result);
	};

	const openForm = (row: ChainRow | null): void => {
		form.setFieldsValue(
			row
				? {
						id: row.id,
						name: row.name,
						description: row.description ?? undefined,
						sourceSubjectType: row.sourceSubjectType,
						sourceSubjectId: row.sourceSubjectId ?? undefined,
						triggerResult: row.triggerResult as ChainForm["triggerResult"],
						targetSubjectType: row.targetSubjectType,
						targetSubjectId: row.targetSubjectId ?? undefined,
						bindingKey: row.bindingKey ?? undefined,
						isEnabled: row.isEnabled,
						action: { mappings: [...row.action.mappings] },
					}
				: {
						name: "",
						sourceSubjectType: "form_instance",
						triggerResult: "approved",
						targetSubjectType: "form_instance",
						isEnabled: true,
						action: { mappings: [] },
					},
		);
		setOpen(true);
	};

	const remove = async (row: ChainRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			deleteApprovalChainSFn({ data: { id: row.id } }),
			{ error: "删除失败" },
		);
		if (!err) await reload();
	};

	const submit = async (): Promise<void> => {
		const values = await form.validateFields();
		setSaving(true);
		const [, err] = await sfnUnwrap(upsertApprovalChainSFn({ data: values }), {
			error: "保存失败",
		});
		setSaving(false);
		if (err) return;
		message.success("已保存");
		setOpen(false);
		await reload();
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<Typography.Title level={4} className="!mb-0">
						跨表单编排
					</Typography.Title>
					<Button type="primary" onClick={() => openForm(null)}>
						新建规则
					</Button>
				</div>
				<Typography.Text type="secondary">
					源单据到达指定终态后，按字段映射自动创建目标表单并提交审批；
					同一条规则对同一源单据只执行一次。
				</Typography.Text>
				<ProTable<ChainRow>
					rowKey="id"
					dataSource={rows}
					pagination={false}
					columns={chainColumns({
						forms: data.forms,
						onEdit: openForm,
						onDelete: remove,
					})}
				/>
			</Space>

			<ChainFormModal
				open={open}
				saving={saving}
				form={form}
				forms={data.forms}
				onCancel={() => setOpen(false)}
				onSubmit={() => void submit()}
			/>
		</PortalPage>
	);
}
