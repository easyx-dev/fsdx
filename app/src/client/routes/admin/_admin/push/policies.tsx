/**
 * 推送策略管理页：场景 → 渠道阶梯（组内并行、组间降级）+ 告警与静默规则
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
import type {
	CreatePolicyInput,
	PushPolicyListItem,
} from "#/services/push/push-config.server";
import { callSfn, sfnUnwrap } from "#/utils/sfn-error";
import { useListQuery } from "#/utils/use-list-query";
import { type ChannelOption, PolicyFormDrawer } from "./-mods/PolicyFormDrawer";
import { policyColumns } from "./-mods/push.columns";
import {
	createPolicySFn,
	deletePolicySFn,
	getChannelOptionsSFn,
	getPolicyListSFn,
	getTemplateListSFn,
	updatePolicySFn,
} from "./-mods/push.functions";

export const Route = createFileRoute("/admin/_admin/push/policies")({
	component: PoliciesPage,
	loader: async () => {
		const [result, channels, templates] = await Promise.all([
			getPolicyListSFn({ data: {} }),
			getChannelOptionsSFn(),
			getTemplateListSFn({ data: { page: 1, pageSize: 100 } }),
		]);
		return { result, channels, templates };
	},
});

function PoliciesPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [drawerOpen, setDrawerOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [editing, setEditing] = useState<PushPolicyListItem | null>(null);
	const [keyword, setKeyword] = useState("");
	const [form] = Form.useForm();

	const list = useListQuery<PushPolicyListItem, { keyword?: string }>({
		initial: initial.result,
		initialFilters: { keyword: undefined },
		errorMessage: "加载推送策略失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters }) =>
				getPolicyListSFn({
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

	const channels = initial.channels as ChannelOption[];
	/** 渠道 id → 名称（阶梯渲染与停用标注） */
	const channelNames = new Map(channels.map((c) => [c.id, c.name]));
	const permissions = { policy: hasPermission(ADMIN_PERMISSIONS.PUSH_POLICY) };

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
		setDrawerOpen(true);
	};

	const handleEdit = (record: PushPolicyListItem) => {
		setEditing(record);
		form.setFieldsValue({
			name: record.name,
			stages: record.stages.map((stage) => ({
				label: stage.label,
				channelIds: stage.channelIds,
			})),
			templateCode: record.templateCode ?? undefined,
			alertOnFailure: record.alertOnFailure,
			silenceWindowSeconds: record.silenceWindowSeconds,
			enabled: record.enabled,
			description: record.description ?? undefined,
		});
		setDrawerOpen(true);
	};

	const handleSave = async () => {
		const values = (await form.validateFields()) as Omit<
			CreatePolicyInput,
			"code"
		>;
		setSaving(true);
		const [, err] = await sfnUnwrap(
			editing
				? updatePolicySFn({ data: { id: editing.id, ...values } })
				: createPolicySFn({
						data: { code: form.getFieldValue("code") as string, ...values },
					}),
		);
		setSaving(false);
		if (err) return;
		message.success(editing ? "策略已更新" : "策略已创建");
		setDrawerOpen(false);
		await list.reload();
	};

	const handleToggleEnabled = async (
		record: PushPolicyListItem,
		enabled: boolean,
	) => {
		const [, err] = await sfnUnwrap(
			updatePolicySFn({ data: { id: record.id, enabled } }),
		);
		if (err) return;
		message.success(enabled ? "策略已启用" : "策略已停用");
		await list.reload();
	};

	const handleDelete = async (record: PushPolicyListItem) => {
		await callSfn(deletePolicySFn({ data: { id: record.id } }));
		await list.reload();
	};

	/** 有启用的策略但阶梯里没有可用渠道时，页面级提示（发不出去且不会报错） */
	const deadScenarios = list.data.records.filter(
		(record) => record.enabled && record.enabledChannels === 0,
	);

	return (
		<AdminListPage
			title="推送策略"
			description="一个业务场景对应一条渠道阶梯：组内并行、组间降级，任一组成功即停止"
			filters={
				<AdminFilters onReset={handleReset}>
					<Input.Search
						placeholder="搜索名称或场景标识..."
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
					disabled={!permissions.policy}
				>
					新建策略
				</Button>
			}
			stats={
				deadScenarios.length > 0 ? (
					<Alert
						type="warning"
						showIcon
						message={`${deadScenarios.map((s) => s.name).join("、")} 当前没有可用渠道，等同停用`}
					/>
				) : undefined
			}
		>
			<ProTable
				dataSource={list.data.records}
				columns={policyColumns({
					sortProps: list.sortProps,
					onEdit: handleEdit,
					onToggleEnabled: (record, enabled) =>
						void handleToggleEnabled(record, enabled),
					onDelete: handleDelete,
					permissions,
					channelNames,
				})}
				rowKey="id"
				loading={list.loading}
				locale={{ emptyText: "暂无策略" }}
				onChange={list.onTableChange}
				pagination={list.pagination}
			/>
			<PolicyFormDrawer
				open={drawerOpen}
				saving={saving}
				editing={editing}
				channels={channels}
				templates={initial.templates.records.map((t) => ({
					code: t.code,
					name: t.name,
				}))}
				form={form}
				onOk={() => void handleSave()}
				onClose={() => setDrawerOpen(false)}
			/>
		</AdminListPage>
	);
}
