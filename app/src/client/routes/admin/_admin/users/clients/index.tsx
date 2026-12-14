/**
 * 客户端用户管理页面：CRUD + 状态管理 + 密码重置，组织架构树作为左侧筛选
 *
 * 左栏组织架构树（默认「全部」）驱动组织 / 部门筛选，右栏为用户表格；
 * 归属调整既可在此页表单内设置，也可在「客户端部门」页按部门批量调整。
 */
import { PlusOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable, withDisabledReason } from "@fsdx/ui-spa/table";
import { AutofillBlocker } from "@fsdx/ui-ssr/form";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Form, Input, Select, Switch, TreeSelect } from "antd";
import type { ChangeEvent } from "react";
import { useCallback, useMemo, useState } from "react";
import {
	AdminFilters,
	AdminFormModal,
	AdminListPage,
	AdminSplitPanel,
	DictSelect,
	FORM_MODAL_WIDTH,
	OrgTreePanel,
	SPLIT_PANEL_WIDTH,
	useAdminAuth,
} from "#/client/components/admin";
import {
	findNode,
	flattenDeptNames,
	toTreeSelectData,
} from "#/client/components/admin/org-tree.model";
import { getClientOrgTreeSFn } from "#/client/sfns/client-org.functions";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";
import type { ClientRoleRecord } from "#/services/client-role/client-role.server";
import type { ClientUserListItem } from "#/services/client-user/client-user.server";
import { callSfn, sfnUnwrap } from "#/utils/sfn-error";
import { useListQuery } from "#/utils/use-list-query";
import type { UserStatus } from "#/validators/common.schemas";
import {
	createClientUserSFn,
	deleteClientUserSFn,
	getClientRolesForSelectSFn,
	getClientUserListSFn,
	resetClientUserPasswordSFn,
	updateClientUserSFn,
} from "./-mods/clients.functions";
import {
	clientUserColumns,
	EMAIL_VERIFIED_OPTIONS,
} from "./-mods/clientUserColumns";

const NO_CREATE_PERMISSION = "无「创建客户端用户」权限";

/**
 * 列表筛选条件：组织与部门由左栏树的选中节点推出，
 * 状态 / 邮箱验证 / 角色由页头筛选控件直传（与关键词搜索并排，不经列头漏斗）
 */
interface ClientUserFilters {
	keyword?: string;
	orgId?: string;
	deptId?: string;
	includeSubDepts?: boolean;
	status?: UserStatus;
	emailVerified?: boolean;
	roleIds?: string[];
}

/** 选中节点 → 筛选条件（未选中即「全部」） */
function filterForNode(node: ClientOrgTreeNode | null): ClientUserFilters {
	if (!node) return { orgId: undefined, deptId: undefined };
	if (node.kind === "org") return { orgId: node.id, deptId: undefined };
	return { orgId: undefined, deptId: node.id, includeSubDepts: true };
}

export const Route = createFileRoute("/admin/_admin/users/clients/")({
	component: ClientsPage,
	loader: async () => {
		const [result, roles, tree] = await Promise.all([
			getClientUserListSFn({ data: {} }),
			getClientRolesForSelectSFn(),
			getClientOrgTreeSFn(),
		]);
		return { result, roles, tree };
	},
});

function ClientsPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [roles] = useState<ClientRoleRecord[]>(initial.roles);
	const [tree] = useState<ClientOrgTreeNode[]>(initial.tree);
	const [selectedKey, setSelectedKey] = useState<string | null>(null);
	const [keyword, setKeyword] = useState("");
	const [includeSubDepts, setIncludeSubDepts] = useState(true);
	const [modalOpen, setModalOpen] = useState(false);
	const [pwdModalOpen, setPwdModalOpen] = useState(false);
	const [editingUser, setEditingUser] = useState<ClientUserListItem | null>(
		null,
	);
	const [saving, setSaving] = useState(false);
	const [form] = Form.useForm();
	const [pwdForm] = Form.useForm();

	const selectedNode = selectedKey ? findNode(tree, selectedKey) : null;
	const isDeptSelected = selectedNode?.kind === "dept";

	const deptSelectData = useMemo(() => toTreeSelectData(tree), [tree]);
	const deptNameMap = useMemo(() => flattenDeptNames(tree), [tree]);
	const selectedDeptIds = (Form.useWatch("deptIds", form) ?? []) as string[];

	const list = useListQuery<ClientUserListItem, ClientUserFilters>({
		initial: initial.result,
		initialFilters: {},
		errorMessage: "加载客户端用户列表失败",
		fetcher: useCallback(
			({ page, pageSize, sortField, sortOrder, filters }) =>
				getClientUserListSFn({
					data: {
						page,
						pageSize,
						sortField,
						sortOrder,
						keyword: filters.keyword,
						orgId: filters.orgId,
						deptId: filters.deptId,
						includeSubDepts: filters.includeSubDepts,
						status: filters.status,
						emailVerified: filters.emailVerified,
						roleIds: filters.roleIds,
					},
				}),
			[],
		),
	});

	const permissions = {
		create: hasPermission(ADMIN_PERMISSIONS.CLIENT_CREATE),
		edit: hasPermission(ADMIN_PERMISSIONS.CLIENT_EDIT),
		delete: hasPermission(ADMIN_PERMISSIONS.CLIENT_DELETE),
	};

	/**
	 * 树选中与页头筛选控件即时生效，各自只提交自身的条件（`list.applyFilters` 为合并语义）——
	 * 搜索框里的草稿只在按下「搜索」时提交，改筛选不会替用户提交半截关键词。
	 */
	const handleSelect = (node: ClientOrgTreeNode | null) => {
		setSelectedKey(node?.key ?? null);
		list.applyFilters({ includeSubDepts, ...filterForNode(node) });
	};

	const handleSearch = () => {
		list.applyFilters({ keyword: keyword.trim() || undefined });
	};

	const handleReset = () => {
		setKeyword("");
		setIncludeSubDepts(true);
		setSelectedKey(null);
		// 重置含页头筛选：三个筛选值一并清空，控件选中项随 filters 受控回落
		list.applyFilters({
			keyword: undefined,
			orgId: undefined,
			deptId: undefined,
			includeSubDepts: true,
			status: undefined,
			emailVerified: undefined,
			roleIds: undefined,
		});
	};

	const handleCreate = () => {
		setEditingUser(null);
		form.resetFields();
		setModalOpen(true);
	};

	const handleEdit = (record: ClientUserListItem) => {
		setEditingUser(record);
		form.setFieldsValue({
			username: record.username,
			email: record.email,
			clientRoleIds: record.clientRoleIds,
			status: record.status,
			emailVerified: record.emailVerified,
			deptIds: record.deptIds,
			primaryDeptId: record.primaryDeptId ?? undefined,
		});
		setModalOpen(true);
	};

	/** 部门集合变化时校正主部门：清空即无主部门，原主部门不在集合内则取第一个 */
	const handleDeptIdsChange = (values: string[]) => {
		const current = form.getFieldValue("primaryDeptId") as string | undefined;
		if (values.length === 0) {
			form.setFieldValue("primaryDeptId", undefined);
			return;
		}
		if (!current || !values.includes(current)) {
			form.setFieldValue("primaryDeptId", values[0]);
		}
	};

	const handleSubmit = async () => {
		try {
			const values = await form.validateFields();
			setSaving(true);
			if (editingUser) {
				await callSfn(
					updateClientUserSFn({
						data: { id: editingUser.id, ...values },
					}),
				);
				message.success("用户信息已更新");
			} else {
				await callSfn(createClientUserSFn({ data: values }));
				message.success("用户已创建");
			}
			setModalOpen(false);
			await list.reload();
		} catch {
			// 表单校验由 antd 提示，SFn 失败由 callSfn 统一提示
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async (record: ClientUserListItem) => {
		const [, err] = await sfnUnwrap(
			deleteClientUserSFn({ data: { id: record.id } }),
			{
				error: "删除失败",
			},
		);
		if (err) return;
		message.success("用户已删除");
		await list.reload();
	};

	const handleResetPwd = (record: ClientUserListItem) => {
		setEditingUser(record);
		pwdForm.resetFields();
		setPwdModalOpen(true);
	};

	const handlePwdSubmit = async () => {
		if (!editingUser) {
			message.warning("请先选择要重置密码的用户");
			return;
		}
		try {
			const values = await pwdForm.validateFields();
			await callSfn(
				resetClientUserPasswordSFn({
					data: { id: editingUser.id, password: values.password },
				}),
			);
			message.success("密码已重置");
			setPwdModalOpen(false);
		} catch {
			// 表单校验由 antd 提示，SFn 失败由 callSfn 统一提示
		}
	};

	const columns = clientUserColumns({
		sortProps: list.sortProps,
		onEdit: handleEdit,
		onResetPwd: handleResetPwd,
		onDelete: handleDelete,
		permissions: { edit: permissions.edit, delete: permissions.delete },
	});

	/** 主部门候选：仅已选部门（未选部门时该表单项不出现） */
	const primaryDeptOptions = selectedDeptIds.map((id) => ({
		label: deptNameMap.get(id) ?? id,
		value: id,
	}));

	return (
		<AdminListPage
			title="客户端用户管理"
			description={
				selectedNode
					? `${selectedNode.kind === "org" ? "组织" : "部门"}：${selectedNode.pathNames} · 成员 ${selectedNode.memberCount} 人`
					: "管理前台注册用户账号、状态与组织归属"
			}
			extra={withDisabledReason(
				<Button
					type="primary"
					icon={<PlusOutlined />}
					disabled={!permissions.create}
					onClick={handleCreate}
				>
					新建用户
				</Button>,
				!permissions.create,
				NO_CREATE_PERMISSION,
			)}
			filters={
				<AdminFilters onReset={handleReset}>
					<Input.Search
						placeholder="搜索用户名或邮箱..."
						value={keyword}
						onChange={(e: ChangeEvent<HTMLInputElement>) =>
							setKeyword(e.target.value)
						}
						onSearch={handleSearch}
						allowClear
						style={{ width: 220 }}
					/>
					<DictSelect<UserStatus>
						dictSlug="user_status"
						allowClear
						placeholder="账号状态"
						style={{ width: 130 }}
						value={list.filters.status}
						onChange={(status) => list.applyFilters({ status })}
					/>
					<Select
						allowClear
						placeholder="邮箱验证"
						style={{ width: 130 }}
						value={list.filters.emailVerified}
						onChange={(emailVerified) => list.applyFilters({ emailVerified })}
						options={EMAIL_VERIFIED_OPTIONS.map(({ value, label }) => ({
							value,
							label,
						}))}
					/>
					<Select
						mode="multiple"
						allowClear
						placeholder="角色"
						style={{ width: 200 }}
						maxTagCount="responsive"
						value={list.filters.roleIds}
						onChange={(roleIds) => list.applyFilters({ roleIds })}
						options={roles.map((role) => ({
							value: role.id,
							label: role.name,
						}))}
					/>
					{isDeptSelected && (
						<span className="flex items-center gap-2 text-sm">
							<Switch
								size="small"
								checked={includeSubDepts}
								onChange={(checked) => {
									setIncludeSubDepts(checked);
									list.applyFilters({ includeSubDepts: checked });
								}}
							/>
							含下级
						</span>
					)}
				</AdminFilters>
			}
		>
			<AdminSplitPanel
				sideTitle="组织架构"
				sideWidth={SPLIT_PANEL_WIDTH.wide}
				resizable
				side={
					<OrgTreePanel
						tree={tree}
						selectedKey={selectedKey}
						onSelect={handleSelect}
						emptyText="暂无组织"
						rootItem={{
							label: "全部",
							onSelect: () => handleSelect(null),
						}}
					/>
				}
			>
				<ProTable
					dataSource={list.data.records}
					columns={columns}
					rowKey="id"
					loading={list.loading}
					locale={{ emptyText: "暂无用户" }}
					onChange={list.onTableChange}
					pagination={list.pagination}
					// 全列摊平后合计超双栏右栏预算（1137），显式允许横向滚动：
					// 关闭列宽校验，实算宽改由 column-budget.test.ts 登记守门
					budget={null}
				/>
			</AdminSplitPanel>

			{/* 创建/编辑弹窗 */}
			<AdminFormModal
				entityName="用户"
				id={editingUser?.id}
				open={modalOpen}
				onClose={() => setModalOpen(false)}
				onOk={handleSubmit}
				submitting={saving}
				width={FORM_MODAL_WIDTH.base}
			>
				<Form form={form} layout="vertical">
					<AutofillBlocker />
					<Form.Item
						name="username"
						label="用户名"
						rules={[{ required: true, message: "请输入用户名" }]}
					>
						<Input placeholder="用户名" />
					</Form.Item>
					<Form.Item
						name="email"
						label="邮箱"
						rules={[
							{ required: true, message: "请输入邮箱" },
							{ type: "email", message: "请输入有效的邮箱地址" },
						]}
					>
						<Input placeholder="user@example.com" />
					</Form.Item>
					<Form.Item name="clientRoleIds" label="角色">
						<Select
							mode="multiple"
							placeholder="选择角色（可多选）"
							options={roles.map((r) => ({
								label: r.name,
								value: r.id,
							}))}
						/>
					</Form.Item>
					<Form.Item
						name="deptIds"
						label="部门"
						extra="可不选；所属组织由主部门推导"
					>
						<TreeSelect
							multiple
							allowClear
							treeDefaultExpandAll
							placeholder="按组织选择部门（可多选）"
							treeData={deptSelectData}
							showCheckedStrategy={TreeSelect.SHOW_ALL}
							onChange={handleDeptIdsChange}
						/>
					</Form.Item>
					{selectedDeptIds.length > 0 && (
						<Form.Item
							name="primaryDeptId"
							label="主部门"
							rules={[{ required: true, message: "请选择主部门" }]}
						>
							<Select placeholder="选择主部门" options={primaryDeptOptions} />
						</Form.Item>
					)}
					{!editingUser && (
						<Form.Item
							name="password"
							label="密码"
							rules={[
								{ required: true, message: "请输入密码" },
								{ min: 6, message: "密码至少 6 个字符" },
							]}
						>
							<Input.Password placeholder="至少 6 位" />
						</Form.Item>
					)}
					{editingUser && (
						<>
							<Form.Item name="status" label="状态">
								<DictSelect dictSlug="user_status" />
							</Form.Item>
							<Form.Item
								name="emailVerified"
								label="邮箱验证"
								valuePropName="checked"
							>
								<Switch />
							</Form.Item>
						</>
					)}
				</Form>
			</AdminFormModal>

			{/* 重置密码弹窗 */}
			<AdminFormModal
				title={`重置密码 — ${editingUser?.username}`}
				open={pwdModalOpen}
				onClose={() => setPwdModalOpen(false)}
				onOk={handlePwdSubmit}
				width={FORM_MODAL_WIDTH.sm}
			>
				<Form form={pwdForm} layout="vertical">
					<AutofillBlocker />
					<Form.Item
						name="password"
						label="新密码"
						rules={[
							{ required: true, message: "请输入新密码" },
							{ min: 6, message: "密码至少 6 个字符" },
						]}
					>
						<Input.Password placeholder="至少 6 位" />
					</Form.Item>
				</Form>
			</AdminFormModal>
		</AdminListPage>
	);
}
