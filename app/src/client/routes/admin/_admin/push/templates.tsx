/**
 * 推送模板管理页：本地 `{{变量}}` 模板（邮件 / 机器人 / HTTP 用；短信模板由服务商控制台管理）
 */
import { PlusOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Form, Input } from "antd";
import { useCallback, useState } from "react";
import {
	AdminFilters,
	AdminListPage,
	useAdminAuth,
} from "#/client/components/admin";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type {
	CreateTemplateInput,
	PushTemplateRecord,
} from "#/services/push/push-config.server";
import { callSfn, sfnUnwrap } from "#/utils/sfn-error";
import { useListQuery } from "#/utils/use-list-query";
import { templateColumns } from "./-mods/push.columns";
import {
	createTemplateSFn,
	deleteTemplateSFn,
	getTemplateListSFn,
	updateTemplateSFn,
} from "./-mods/push.functions";
import { TemplateFormModal } from "./-mods/TemplateFormModal";

export const Route = createFileRoute("/admin/_admin/push/templates")({
	component: TemplatesPage,
	loader: async () => {
		const result = await getTemplateListSFn({ data: {} });
		return { result };
	},
});

function TemplatesPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [modalOpen, setModalOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [editing, setEditing] = useState<PushTemplateRecord | null>(null);
	const [keyword, setKeyword] = useState("");
	const [form] = Form.useForm();

	const list = useListQuery<PushTemplateRecord, { keyword?: string }>({
		initial: initial.result,
		initialFilters: { keyword: undefined },
		errorMessage: "加载推送模板失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters }) =>
				getTemplateListSFn({
					data: {
						page,
						pageSize,
						sortField,
						sortOrder,
						keyword: filters.keyword,
					},
				}),
			[],
		),
	});

	const permissions = {
		template: hasPermission(ADMIN_PERMISSIONS.PUSH_TEMPLATE),
	};

	const handleSearch = () => {
		list.applyFilters({ keyword: keyword.trim() || undefined });
	};

	const handleReset = () => {
		setKeyword("");
		list.applyFilters({ keyword: undefined });
	};

	const handleCreate = () => {
		setEditing(null);
		form.resetFields();
		setModalOpen(true);
	};

	const handleEdit = (record: PushTemplateRecord) => {
		setEditing(record);
		form.setFieldsValue({
			name: record.name,
			channelType: record.channelType ?? undefined,
			format: record.format,
			title: record.title ?? undefined,
			content: record.content,
			variables: record.variables,
			enabled: record.enabled,
			description: record.description ?? undefined,
		});
		setModalOpen(true);
	};

	const handleSave = async () => {
		const values = (await form.validateFields()) as Omit<
			CreateTemplateInput,
			"code"
		>;
		setSaving(true);
		const [, err] = await sfnUnwrap(
			editing
				? updateTemplateSFn({ data: { id: editing.id, ...values } })
				: createTemplateSFn({
						data: { code: form.getFieldValue("code") as string, ...values },
					}),
		);
		setSaving(false);
		if (err) return;
		message.success(editing ? "模板已更新" : "模板已创建");
		setModalOpen(false);
		await list.reload();
	};

	const handleDelete = async (record: PushTemplateRecord) => {
		await callSfn(deleteTemplateSFn({ data: { id: record.id } }));
		await list.reload();
	};

	return (
		<AdminListPage
			title="推送模板"
			description="本地内容模板，用 {{变量}} 占位符渲染标题与正文；短信文案由服务商控制台维护"
			filters={
				<AdminFilters onReset={handleReset}>
					<Input.Search
						placeholder="搜索名称或标识..."
						value={keyword}
						onChange={(e) => setKeyword(e.target.value)}
						onSearch={handleSearch}
						allowClear
						style={{ width: 260 }}
					/>
				</AdminFilters>
			}
			extra={
				<Button
					type="primary"
					icon={<PlusOutlined />}
					onClick={handleCreate}
					disabled={!permissions.template}
				>
					新建模板
				</Button>
			}
		>
			<ProTable
				dataSource={list.data.records}
				columns={templateColumns({
					sortProps: list.sortProps,
					onEdit: handleEdit,
					onDelete: handleDelete,
					permissions,
				})}
				rowKey="id"
				loading={list.loading}
				locale={{ emptyText: "暂无模板" }}
				onChange={list.onTableChange}
				pagination={list.pagination}
			/>
			<TemplateFormModal
				open={modalOpen}
				saving={saving}
				editing={editing}
				form={form}
				onOk={() => void handleSave()}
				onCancel={() => setModalOpen(false)}
			/>
		</AdminListPage>
	);
}
