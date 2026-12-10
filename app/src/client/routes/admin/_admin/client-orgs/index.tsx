/**
 * 客户端组织管理页：组织的增删改查（部门与成员在「客户端部门」页维护）
 *
 * 组织数量少（公司 / 单位级），故列表全量展示不分页，统计列直接取组织架构树的聚合值。
 */
import { PlusOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable, withDisabledReason } from "@fsdx/ui-spa/table";
import { createFileRoute } from "@tanstack/react-router";
import { Button, Form } from "antd";
import { useCallback, useState } from "react";
import { AdminListPage, useAdminAuth } from "#/client/components/admin";
import {
	createOrgSFn,
	deleteOrgSFn,
	getClientOrgTreeSFn,
	updateOrgSFn,
} from "#/client/sfns/client-org.functions";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";
import { callSfn, sfnUnwrap } from "#/utils/sfn-error";
import { OrgFormModal, type OrgFormValues } from "./-mods/OrgFormModal";
import { type OrgRow, orgColumns } from "./-mods/orgColumns";

const NO_CREATE_PERMISSION = "无「创建客户端组织」权限";

/** 统计组织下全部层级的部门数 */
function countDepts(node: ClientOrgTreeNode): number {
	return node.children.reduce(
		(total, child) => total + 1 + countDepts(child),
		0,
	);
}

/** 组织架构树 → 组织表格行 */
function toOrgRows(tree: ClientOrgTreeNode[]): OrgRow[] {
	return tree.map((org) => ({
		id: org.id,
		code: org.code,
		name: org.name,
		description: org.description,
		deptCount: countDepts(org),
		memberCount: org.memberCount,
	}));
}

export const Route = createFileRoute("/admin/_admin/client-orgs/")({
	component: ClientOrgsPage,
	loader: async () => ({ orgs: toOrgRows(await getClientOrgTreeSFn()) }),
});

function ClientOrgsPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [rows, setRows] = useState<OrgRow[]>(initial.orgs);
	const [modalOpen, setModalOpen] = useState(false);
	const [editing, setEditing] = useState<OrgRow | null>(null);
	const [saving, setSaving] = useState(false);
	const [form] = Form.useForm();

	const permissions = {
		create: hasPermission(ADMIN_PERMISSIONS.CLIENT_ORG_CREATE),
		edit: hasPermission(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT),
		delete: hasPermission(ADMIN_PERMISSIONS.CLIENT_ORG_DELETE),
	};

	const refresh = useCallback(async () => {
		setRows(toOrgRows(await getClientOrgTreeSFn()));
	}, []);

	const handleCreate = () => {
		setEditing(null);
		form.resetFields();
		setModalOpen(true);
	};

	const handleEdit = (record: OrgRow) => {
		setEditing(record);
		form.setFieldsValue({
			code: record.code,
			name: record.name,
			description: record.description ?? undefined,
		});
		setModalOpen(true);
	};

	const handleSubmit = async (values: OrgFormValues) => {
		setSaving(true);
		try {
			if (editing) {
				await callSfn(updateOrgSFn({ data: { id: editing.id, ...values } }));
				message.success("组织已更新");
			} else {
				await callSfn(createOrgSFn({ data: values }));
				message.success("组织已创建");
			}
			setModalOpen(false);
			await refresh();
		} catch {
			// 表单校验由 antd 提示，SFn 失败由 callSfn 统一提示
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async (record: OrgRow) => {
		const [, err] = await sfnUnwrap(deleteOrgSFn({ data: { id: record.id } }), {
			error: "删除组织失败",
		});
		if (err) return;
		message.success("组织已删除");
		await refresh();
	};

	const columns = orgColumns({
		onEdit: handleEdit,
		onDelete: handleDelete,
		permissions: { edit: permissions.edit, delete: permissions.delete },
	});

	return (
		<AdminListPage
			title="客户端组织"
			description="维护客户端组织；部门结构与成员归属在「客户端部门」页维护"
			extra={withDisabledReason(
				<Button
					type="primary"
					icon={<PlusOutlined />}
					disabled={!permissions.create}
					onClick={handleCreate}
				>
					新建组织
				</Button>,
				!permissions.create,
				NO_CREATE_PERMISSION,
			)}
		>
			<ProTable
				dataSource={rows}
				columns={columns}
				rowKey="id"
				locale={{ emptyText: "暂无组织，请先新建组织" }}
				pagination={false}
			/>

			<OrgFormModal
				open={modalOpen}
				editing={editing ? { id: editing.id } : null}
				form={form}
				submitting={saving}
				onCancel={() => setModalOpen(false)}
				onSubmit={handleSubmit}
			/>
		</AdminListPage>
	);
}
