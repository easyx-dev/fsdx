/**
 * 推送渠道管理页：渠道 CRUD + 启停 + 测试发送
 * 列表骨架 / 查询状态 / 分页排序统一走 AdminListPage + useListQuery
 */
import { PlusOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Alert, Button, Form, Input } from "antd";
import { useCallback, useState } from "react";
import {
	AdminFilters,
	AdminListPage,
	useAdminAuth,
} from "#/client/components/admin";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type { PushChannelListItem } from "#/services/push/push-config.server";
import { callSfn, sfnUnwrap } from "#/utils/sfn-error";
import { useListQuery } from "#/utils/use-list-query";
import { ChannelFormModal } from "./-mods/ChannelFormModal";
import { channelColumns } from "./-mods/push.columns";
import {
	type ChannelFormValues,
	toChannelFormValues,
	toChannelPayload,
	toChannelUpdatePayload,
} from "./-mods/push.form";
import {
	createChannelSFn,
	deleteChannelSFn,
	getChannelListSFn,
	testSendSFn,
	updateChannelSFn,
} from "./-mods/push.functions";
import { TestSendModal } from "./-mods/TestSendModal";

export const Route = createFileRoute("/admin/_admin/push/channels")({
	component: ChannelsPage,
	loader: async () => {
		const result = await getChannelListSFn({ data: {} });
		return { result };
	},
});

function ChannelsPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [modalOpen, setModalOpen] = useState(false);
	const [testOpen, setTestOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [sending, setSending] = useState(false);
	const [editing, setEditing] = useState<PushChannelListItem | null>(null);
	const [testing, setTesting] = useState<PushChannelListItem | null>(null);
	const [keyword, setKeyword] = useState("");
	const [form] = Form.useForm();
	const [testForm] = Form.useForm();

	const list = useListQuery<PushChannelListItem, { keyword?: string }>({
		initial: initial.result,
		initialFilters: { keyword: undefined },
		errorMessage: "加载推送渠道失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters }) =>
				getChannelListSFn({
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
		channel: hasPermission(ADMIN_PERMISSIONS.PUSH_CHANNEL),
		test: hasPermission(ADMIN_PERMISSIONS.PUSH_CHANNEL),
	};

	const handleCreate = () => {
		setEditing(null);
		form.resetFields();
		setModalOpen(true);
	};

	const handleEdit = (record: PushChannelListItem) => {
		setEditing(record);
		form.setFieldsValue(toChannelFormValues(record));
		setModalOpen(true);
	};

	const handleSave = async () => {
		const values = (await form.validateFields()) as ChannelFormValues;
		const payload = toChannelPayload(values);
		setSaving(true);
		const code = form.getFieldValue("code") as string | undefined;
		const [, err] = await sfnUnwrap(
			editing
				? updateChannelSFn({
						data: toChannelUpdatePayload(editing.id, payload),
					})
				: createChannelSFn({ data: { code: code ?? "", ...payload } }),
		);
		setSaving(false);
		if (err) return;
		message.success(editing ? "渠道已更新" : "渠道已创建");
		setModalOpen(false);
		await list.reload();
	};

	const handleToggleEnabled = async (
		record: PushChannelListItem,
		enabled: boolean,
	) => {
		const [, err] = await sfnUnwrap(
			updateChannelSFn({ data: { id: record.id, enabled } }),
		);
		if (err) return;
		message.success(enabled ? "渠道已启用" : "渠道已停用");
		await list.reload();
	};

	const handleDelete = async (record: PushChannelListItem) => {
		await callSfn(deleteChannelSFn({ data: { id: record.id } }));
		await list.reload();
	};

	const handleTest = (record: PushChannelListItem) => {
		setTesting(record);
		setTestOpen(true);
	};

	const handleSendTest = async () => {
		if (!testing) return;
		const values = (await testForm.validateFields()) as {
			address?: string;
			title?: string;
			content: string;
		};
		setSending(true);
		const [result] = await sfnUnwrap(
			testSendSFn({ data: { channelId: testing.id, ...values } }),
		);
		setSending(false);
		if (!result) return;
		if (result.ok) {
			message.success("测试消息已发送，可在投递记录页查看明细");
			setTestOpen(false);
			return;
		}
		message.error(result.error ?? "测试发送失败，请查看投递记录");
	};

	/** 关键词搜索（回到第一页） */
	const handleSearch = () => {
		list.applyFilters({ keyword: keyword.trim() || undefined });
	};

	const handleReset = () => {
		setKeyword("");
		list.applyFilters({ keyword: undefined });
	};

	const emailChannelDisabled = list.data.records.some(
		(record) => record.code === "default-email" && !record.enabled,
	);

	return (
		<AdminListPage
			title="推送渠道"
			description="邮件 / 短信 / 群机器人 / 自定义 HTTP 的传输配置；凭据保存后不回显，留空表示不修改"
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
					disabled={!permissions.channel}
				>
					新建渠道
				</Button>
			}
			stats={
				emailChannelDisabled ? (
					<Alert
						type="warning"
						showIcon
						message="默认邮件渠道已停用：注册验证码与找回密码将无法发送"
					/>
				) : undefined
			}
		>
			<ProTable
				dataSource={list.data.records}
				columns={channelColumns({
					sortProps: list.sortProps,
					onEdit: handleEdit,
					onTest: handleTest,
					onToggleEnabled: (record, enabled) =>
						void handleToggleEnabled(record, enabled),
					onDelete: handleDelete,
					permissions,
				})}
				rowKey="id"
				loading={list.loading}
				locale={{ emptyText: "暂无渠道" }}
				onChange={list.onTableChange}
				pagination={list.pagination}
			/>
			<ChannelFormModal
				open={modalOpen}
				saving={saving}
				editing={editing}
				form={form}
				onOk={() => void handleSave()}
				onCancel={() => setModalOpen(false)}
			/>
			<TestSendModal
				open={testOpen}
				sending={sending}
				channel={testing}
				form={testForm}
				onOk={() => void handleSendTest()}
				onCancel={() => setTestOpen(false)}
			/>
		</AdminListPage>
	);
}
