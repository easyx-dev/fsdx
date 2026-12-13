/**
 * 审批意见模板维护：增删改 + 启停 + 适用动作
 *
 * 数据寄存在「审批意见模板」字典里（文本选项 + 排序 + 启停正是字典的能力），
 * 因此这里只做审批语义的编辑界面，不另建一套存储。
 */

import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Form, Space, Typography } from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	createApprovalCommentTemplateSFn,
	deleteApprovalCommentTemplateSFn,
	listApprovalCommentTemplatesAdminSFn,
	setApprovalCommentTemplateStatusSFn,
	updateApprovalCommentTemplateSFn,
} from "#/client/sfns/approval-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
import { CommentTemplateModal } from "./-mods/CommentTemplateModal";
import {
	commentTemplateColumns,
	type TemplateRow,
} from "./-mods/commentTemplateColumns";

/** 适用动作取值来自服务端视图 */
type CommentAction = TemplateRow["actions"][number];

export const Route = createFileRoute(
	"/portal/_portal/manage/approval/comments",
)({
	loader: async () => listApprovalCommentTemplatesAdminSFn(),
	component: ApprovalCommentsPage,
});

function ApprovalCommentsPage() {
	const initial = Route.useLoaderData();
	const [rows, setRows] = useState<TemplateRow[]>(initial);
	const [editing, setEditing] = useState<TemplateRow | null>(null);
	const [creating, setCreating] = useState(false);
	const [saving, setSaving] = useState(false);
	const [form] = Form.useForm<{ text: string; actions: CommentAction[] }>();

	const reload = async (): Promise<void> => {
		const [result, err] = await sfnUnwrap(
			listApprovalCommentTemplatesAdminSFn(),
			{ error: "读取意见模板失败" },
		);
		if (err || !result) return;
		setRows(result);
	};

	const openForm = (row: TemplateRow | null): void => {
		setEditing(row);
		setCreating(row === null);
		form.setFieldsValue({
			text: row?.text ?? "",
			actions: [...(row?.actions ?? [])] as CommentAction[],
		});
	};

	const remove = async (row: TemplateRow): Promise<void> => {
		const [, err] = await sfnUnwrap(
			deleteApprovalCommentTemplateSFn({ data: { id: row.id } }),
			{ error: "删除失败" },
		);
		if (!err) await reload();
	};

	const toggleStatus = (row: TemplateRow, enabled: boolean): void => {
		void (async () => {
			const [, err] = await sfnUnwrap(
				setApprovalCommentTemplateStatusSFn({
					data: { id: row.id, enabled },
				}),
				{ error: "切换状态失败" },
			);
			if (!err) await reload();
		})();
	};

	const submit = async (): Promise<void> => {
		const values = await form.validateFields();
		setSaving(true);
		const [, err] = editing
			? await sfnUnwrap(
					updateApprovalCommentTemplateSFn({
						data: { id: editing.id, ...values },
					}),
					{ error: "保存失败" },
				)
			: await sfnUnwrap(createApprovalCommentTemplateSFn({ data: values }), {
					error: "保存失败",
				});
		setSaving(false);
		if (err) return;
		message.success("已保存");
		setEditing(null);
		setCreating(false);
		await reload();
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<Typography.Title level={4} className="!mb-0">
						意见模板
					</Typography.Title>
					<Button type="primary" onClick={() => openForm(null)}>
						新建模板
					</Button>
				</div>
				<Typography.Text type="secondary">
					审批处理时点一下即可填入意见；不选适用动作表示所有动作都可用。
				</Typography.Text>
				<ProTable<TemplateRow>
					rowKey="id"
					dataSource={rows}
					pagination={false}
					columns={commentTemplateColumns({
						onEdit: openForm,
						onDelete: remove,
						onToggleStatus: toggleStatus,
					})}
				/>
			</Space>

			<CommentTemplateModal
				open={creating || editing !== null}
				editing={editing !== null}
				saving={saving}
				form={form}
				onCancel={() => {
					setEditing(null);
					setCreating(false);
				}}
				onSubmit={() => void submit()}
			/>
		</PortalPage>
	);
}
