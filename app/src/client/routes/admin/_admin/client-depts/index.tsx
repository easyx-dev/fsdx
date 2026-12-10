/**
 * 客户端部门管理页：左栏「组织 → 部门」树（可拖拽调整 + 节点操作）+ 右栏选中节点详情
 *
 * 组织本身在「客户端组织」页维护，本页只管部门结构；成员归属通过详情里的「管理成员」抽屉调整。
 */
import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute } from "@tanstack/react-router";
import { Form } from "antd";
import { useCallback, useState } from "react";
import {
	AdminListPage,
	AdminSplitPanel,
	type DropInput,
	OrgTreePanel,
	SPLIT_PANEL_WIDTH,
	useAdminAuth,
} from "#/client/components/admin";
import {
	findNode,
	resolveOrgTreeDrop,
} from "#/client/components/admin/org-tree.model";
import { getClientOrgTreeSFn } from "#/client/sfns/client-org.functions";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";
import { callSfn, sfnUnwrap } from "#/utils/sfn-error";
import {
	createDeptSFn,
	deleteDeptSFn,
	moveDeptSFn,
	reorderOrgsSFn,
	updateDeptSFn,
} from "./-mods/client-depts.functions";
import { DeptDetailPanel } from "./-mods/DeptDetailPanel";
import { DeptFormModal, type DeptFormValues } from "./-mods/DeptFormModal";
import { DeptMembersDrawer } from "./-mods/DeptMembersDrawer";

/** 部门表单弹窗的上下文：新建需要归属组织与父节点，编辑需要当前负责人 */
interface DeptFormTarget {
	orgId: string;
	orgName: string;
	parentId: string | null;
	editing: {
		id: string;
		leaderUserId: string | null;
		leaderName: string | null;
	} | null;
}

export const Route = createFileRoute("/admin/_admin/client-depts/")({
	component: ClientDeptsPage,
	loader: async () => ({ tree: await getClientOrgTreeSFn() }),
});

function ClientDeptsPage() {
	const initial = Route.useLoaderData();
	const { hasPermission } = useAdminAuth();
	const [tree, setTree] = useState<ClientOrgTreeNode[]>(initial.tree);
	const [selectedKey, setSelectedKey] = useState<string | null>(
		initial.tree[0]?.key ?? null,
	);
	const [target, setTarget] = useState<DeptFormTarget | null>(null);
	const [deptModalOpen, setDeptModalOpen] = useState(false);
	const [membersOpen, setMembersOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [deptForm] = Form.useForm();

	const permissions = {
		create: hasPermission(ADMIN_PERMISSIONS.CLIENT_ORG_CREATE),
		edit: hasPermission(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT),
		remove: hasPermission(ADMIN_PERMISSIONS.CLIENT_ORG_DELETE),
	};

	const selectedNode = selectedKey ? findNode(tree, selectedKey) : null;
	const orgName =
		selectedNode && selectedNode.kind === "dept"
			? (findNode(tree, selectedNode.orgId)?.name ?? null)
			: null;

	/** 结构变更后刷新树；选中节点被删除时回落到第一个组织 */
	const refreshTree = useCallback(async (preferredKey?: string) => {
		const next = await getClientOrgTreeSFn();
		setTree(next);
		setSelectedKey((current) => {
			const wanted = preferredKey ?? current;
			const kept = wanted ? findNode(next, wanted) : null;
			return kept?.key ?? next[0]?.key ?? null;
		});
	}, []);

	const openCreate = (orgId: string, parentId: string | null) => {
		setTarget({
			orgId,
			orgName: findNode(tree, orgId)?.name ?? "",
			parentId,
			editing: null,
		});
		deptForm.resetFields();
		setDeptModalOpen(true);
	};

	const openEdit = (node: ClientOrgTreeNode) => {
		setTarget({
			orgId: node.orgId,
			orgName: findNode(tree, node.orgId)?.name ?? "",
			parentId: node.parentId,
			editing: {
				id: node.id,
				leaderUserId: node.leaderUserId,
				leaderName: node.leaderName,
			},
		});
		deptForm.setFieldsValue({
			code: node.code,
			name: node.name,
			leaderUserId: node.leaderUserId ?? undefined,
			description: node.description ?? undefined,
		});
		setDeptModalOpen(true);
	};

	const handleSubmit = async (values: DeptFormValues) => {
		if (!target) return;
		setSaving(true);
		try {
			if (target.editing) {
				await callSfn(
					updateDeptSFn({ data: { id: target.editing.id, ...values } }),
				);
				message.success("部门已更新");
				setDeptModalOpen(false);
				await refreshTree(target.editing.id);
				return;
			}
			const created = await callSfn(
				createDeptSFn({
					data: {
						orgId: target.orgId,
						parentId: target.parentId,
						...values,
					},
				}),
			);
			message.success("部门已创建");
			setDeptModalOpen(false);
			await refreshTree(created.id);
		} catch {
			// 表单校验由 antd 提示，SFn 失败由 callSfn 统一提示
		} finally {
			setSaving(false);
		}
	};

	const handleDelete = async (node: ClientOrgTreeNode) => {
		const [, err] = await sfnUnwrap(deleteDeptSFn({ data: { id: node.id } }), {
			error: "删除部门失败",
		});
		if (err) return;
		message.success("部门已删除");
		await refreshTree();
	};

	const handleDrop = async (input: DropInput) => {
		const resolution = resolveOrgTreeDrop(input);
		if (!resolution.ok) {
			message.warning(resolution.reason);
			return;
		}
		try {
			if (resolution.kind === "org") {
				await callSfn(
					reorderOrgsSFn({ data: { orderedIds: resolution.orderedIds } }),
				);
			} else {
				await callSfn(
					moveDeptSFn({
						data: {
							id: resolution.id,
							parentId: resolution.parentId,
							siblingOrderIds: resolution.siblingOrderIds,
						},
					}),
				);
			}
			await refreshTree();
		} catch {
			// 失败原因由 callSfn 统一提示；树数据受控于 state，无需回滚
		}
	};

	return (
		<AdminListPage
			title="客户端部门"
			description={
				selectedNode
					? `${orgName ? `${orgName} / ` : ""}${selectedNode.pathNames} · 成员 ${selectedNode.memberCount} 人`
					: "维护客户端组织下的部门结构；组织本身在「客户端组织」页维护"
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
						onSelect={(node) => setSelectedKey(node.key)}
						onDrop={(input) => void handleDrop(input)}
						permissions={permissions}
						emptyText="暂无组织，请先在「客户端组织」页新建组织"
						actions={{
							onCreateDept: openCreate,
							onEditDept: openEdit,
							onDeleteDept: (node) => void handleDelete(node),
						}}
					/>
				}
			>
				<DeptDetailPanel
					node={selectedNode}
					orgName={orgName}
					permissions={permissions}
					onCreateChild={() => {
						if (!selectedNode) return;
						openCreate(
							selectedNode.orgId,
							selectedNode.kind === "dept" ? selectedNode.id : null,
						);
					}}
					onEdit={
						selectedNode?.kind === "dept"
							? () => openEdit(selectedNode)
							: undefined
					}
					onDelete={
						selectedNode?.kind === "dept"
							? () => void handleDelete(selectedNode)
							: undefined
					}
					onManageMembers={() => setMembersOpen(true)}
				/>
			</AdminSplitPanel>

			<DeptFormModal
				open={deptModalOpen}
				editing={target?.editing ?? null}
				leaderName={target?.editing?.leaderName ?? null}
				orgName={target?.orgName ?? ""}
				form={deptForm}
				submitting={saving}
				onCancel={() => setDeptModalOpen(false)}
				onSubmit={handleSubmit}
			/>

			<DeptMembersDrawer
				open={membersOpen}
				dept={selectedNode?.kind === "dept" ? selectedNode : null}
				canEdit={permissions.edit}
				onClose={() => setMembersOpen(false)}
				onChanged={() => void refreshTree()}
			/>
		</AdminListPage>
	);
}
