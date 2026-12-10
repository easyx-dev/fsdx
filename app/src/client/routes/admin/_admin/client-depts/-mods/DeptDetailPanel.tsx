/**
 * 部门 / 组织详情面板：右栏展示选中节点的字段与操作入口
 *
 * 详情用 DetailGrid 渲染（与行展开面板同一套视觉），操作按钮与本页树节点菜单等价，
 * 但常显在右栏，避免只能靠左栏 hover 菜单发现。
 */
import {
	DeleteOutlined,
	EditOutlined,
	PlusOutlined,
	UserOutlined,
} from "@ant-design/icons";
import { DetailGrid, withDisabledReason } from "@fsdx/ui-spa/table";
import { Button, Space, Tag } from "antd";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";

interface DeptDetailPanelProps {
	/** 选中节点（组织或部门）；未选中时为 null */
	node: ClientOrgTreeNode | null;
	/** 部门所属组织名称（组织节点为 null） */
	orgName: string | null;
	permissions: { create: boolean; edit: boolean; remove: boolean };
	/** 在当前节点下新建部门 */
	onCreateChild: () => void;
	/** 编辑当前节点（组织节点不提供，组织归属「客户端组织」页维护） */
	onEdit?: () => void;
	onDelete?: () => void;
	/** 管理该部门成员（仅部门节点可用） */
	onManageMembers: () => void;
}

/** 路径段数即层级（根级为 1） */
function deptLevel(path: string | null): number {
	if (!path) return 0;
	return path.split("/").filter(Boolean).length;
}

const NO_CREATE_PERMISSION = "无「创建客户端组织」权限";
const NO_EDIT_PERMISSION = "无「编辑客户端组织」权限";
const NO_DELETE_PERMISSION = "无「删除客户端组织」权限";

export function DeptDetailPanel({
	node,
	orgName,
	permissions,
	onCreateChild,
	onEdit,
	onDelete,
	onManageMembers,
}: DeptDetailPanelProps) {
	if (!node) {
		return (
			<div className="flex h-full items-center justify-center border border-border p-6 text-sm text-foreground-tertiary">
				请在左侧选择组织或部门查看详情
			</div>
		);
	}

	const isOrg = node.kind === "org";
	const items = isOrg
		? [
				{ key: "code", label: "编码", fieldKey: "code", value: node.code },
				{
					key: "deptCount",
					label: "部门数",
					value: String(node.children.length),
				},
				{
					key: "memberCount",
					label: "成员数",
					value: String(node.memberCount),
				},
				{ key: "description", label: "说明", value: node.description },
			]
		: [
				{ key: "code", label: "编码", fieldKey: "code", value: node.code },
				{ key: "org", label: "所属组织", value: orgName },
				{ key: "leader", label: "负责人", value: node.leaderName },
				{ key: "level", label: "层级", value: `第 ${deptLevel(node.path)} 层` },
				{ key: "members", label: "直属成员", value: String(node.memberCount) },
				{ key: "path", label: "全路径", value: node.pathNames },
				{ key: "description", label: "说明", value: node.description },
			];

	return (
		<div className="border border-border">
			<div className="flex flex-wrap items-center gap-2 border-b border-border bg-background-secondary px-4 py-3">
				<Tag color={isOrg ? "processing" : "default"}>
					{isOrg ? "组织" : "部门"}
				</Tag>
				<span className="font-semibold text-foreground text-sm">
					{node.name}
				</span>
				<span className="text-xs text-foreground-tertiary">
					{isOrg ? "组织信息在「客户端组织」页维护" : node.pathNames}
				</span>
				<Space size={4} className="ml-auto">
					{withDisabledReason(
						<Button
							size="small"
							icon={<PlusOutlined />}
							disabled={!permissions.create}
							onClick={onCreateChild}
						>
							{isOrg ? "新建部门" : "新建下级"}
						</Button>,
						!permissions.create,
						NO_CREATE_PERMISSION,
					)}
					{onEdit &&
						withDisabledReason(
							<Button
								size="small"
								icon={<EditOutlined />}
								disabled={!permissions.edit}
								onClick={onEdit}
							>
								编辑
							</Button>,
							!permissions.edit,
							NO_EDIT_PERMISSION,
						)}
					{!isOrg &&
						withDisabledReason(
							<Button
								size="small"
								icon={<UserOutlined />}
								disabled={!permissions.edit}
								onClick={onManageMembers}
							>
								管理成员
							</Button>,
							!permissions.edit,
							NO_EDIT_PERMISSION,
						)}
					{onDelete &&
						withDisabledReason(
							<Button
								size="small"
								danger
								icon={<DeleteOutlined />}
								disabled={!permissions.remove}
								onClick={onDelete}
							>
								删除
							</Button>,
							!permissions.remove,
							NO_DELETE_PERMISSION,
						)}
				</Space>
			</div>
			<div className="p-4">
				<DetailGrid items={items} />
			</div>
		</div>
	);
}
