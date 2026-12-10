/**
 * 组织架构树：组织 → 部门合并树，支持拖拽调整与节点操作
 *
 * 两个消费方共用：部门管理页（带节点操作与拖拽）与客户端用户页（只读选择，作侧栏筛选）。
 * 行内只保留一个「更多」菜单——左栏 200px 且多层缩进，节点名必须留出宽度；
 * 只读模式下不传 `actions`，菜单整体不渲染。
 */
import {
	DeleteOutlined,
	EditOutlined,
	MoreOutlined,
	PlusOutlined,
} from "@ant-design/icons";
import type { MenuProps, TreeProps } from "antd";
import { Button, Dropdown, Tooltip, Tree } from "antd";
import type { ReactNode } from "react";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";
import type { DropInput } from "./org-tree.model";
import { findNode } from "./org-tree.model";

/** 节点操作回调（部门管理页提供；不传即只读） */
export interface OrgTreeActions {
	/** 新建部门：组织节点下为根级（parentId 为 null），部门节点下为下级 */
	onCreateDept: (orgId: string, parentId: string | null) => void;
	onEditDept: (dept: ClientOrgTreeNode) => void;
	onDeleteDept: (dept: ClientOrgTreeNode) => void;
	/** 组织维护入口（组织节点菜单）；不传则组织节点只保留「新建部门」 */
	onEditOrg?: (org: ClientOrgTreeNode) => void;
	onDeleteOrg?: (org: ClientOrgTreeNode) => void;
}

interface OrgTreePanelProps {
	tree: ClientOrgTreeNode[];
	selectedKey: string | null;
	onSelect: (node: ClientOrgTreeNode) => void;
	/** 节点操作；不传则只读 */
	actions?: OrgTreeActions;
	/** 操作权限开关（只读模式下忽略） */
	permissions?: { create: boolean; edit: boolean; remove: boolean };
	/** 拖拽调整；不传则不可拖 */
	onDrop?: (input: DropInput) => void;
	/**
	 * 虚拟根节点（筛选场景的「全部」）：作为树的最顶级节点，组织挂其下
	 * 未传则不渲染；选中状态由 `selectedKey === null` 表达
	 */
	rootItem?: {
		label: string;
		onSelect: () => void;
	};
	/** 空树提示文案 */
	emptyText?: string;
}

/** 虚拟根节点（「全部」）的 key：与真实 id 不可能撞车 */
const ROOT_KEY = "__org_tree_root__";

/** 节点菜单键：组织与部门共用壳，文案与动作不同 */
type NodeMenuKey = "createDept" | "edit" | "delete";

/** antd Tree 数据项（title 已渲染） */
interface AntdTreeNode {
	key: string;
	title: ReactNode;
	children: AntdTreeNode[];
}

export function OrgTreePanel(props: OrgTreePanelProps) {
	const { tree, selectedKey, actions, onDrop } = props;
	const permissions = props.permissions ?? {
		create: true,
		edit: true,
		remove: true,
	};
	const canDrag = !!onDrop && permissions.edit;

	const handleMenu = (node: ClientOrgTreeNode, key: NodeMenuKey) => {
		if (!actions) return;
		if (key === "createDept") {
			actions.onCreateDept(node.orgId, node.kind === "dept" ? node.id : null);
			return;
		}
		if (key === "edit") {
			if (node.kind === "org") actions.onEditOrg?.(node);
			else actions.onEditDept(node);
			return;
		}
		if (node.kind === "org") actions.onDeleteOrg?.(node);
		else actions.onDeleteDept(node);
	};

	const menuItems = (node: ClientOrgTreeNode): MenuProps["items"] => {
		const isOrg = node.kind === "org";
		const canEdit = isOrg ? !!actions?.onEditOrg : true;
		const canDelete = isOrg ? !!actions?.onDeleteOrg : true;
		const items: MenuProps["items"] = [
			{
				key: "createDept",
				icon: <PlusOutlined />,
				label: isOrg ? "新建部门" : "新建下级部门",
				disabled: !permissions.create,
			},
		];
		if (canEdit) {
			items.push({
				key: "edit",
				icon: <EditOutlined />,
				label: isOrg ? "编辑组织" : "编辑部门",
				disabled: !permissions.edit,
			});
		}
		if (canDelete) {
			items.push(
				{ type: "divider" },
				{
					key: "delete",
					icon: <DeleteOutlined />,
					label: isOrg ? "删除组织" : "删除部门",
					danger: true,
					disabled: !permissions.remove,
				},
			);
		}
		return items;
	};

	/** 节点标题：名称 + 成员数 + （可选）操作菜单 */
	const renderTitle = (node: ClientOrgTreeNode) => {
		const items = menuItems(node);
		const actionItems = (items ?? []).flatMap((item) =>
			item && item.type !== "divider" ? [item] : [],
		);
		const allDisabled =
			actionItems.length > 0 &&
			actionItems.every((item) => "disabled" in item && item.disabled);

		return (
			<span className="group flex min-w-0 items-center gap-1.5 pr-1">
				<span className="min-w-0 flex-1 truncate">{node.name}</span>
				<Tooltip title={`编码 ${node.code}`}>
					<span className="shrink-0 text-xs tabular-nums text-foreground-tertiary">
						{node.memberCount}
					</span>
				</Tooltip>
				{actions && (
					<Tooltip title={allDisabled ? "无组织架构维护权限" : undefined}>
						<Dropdown
							trigger={["click"]}
							disabled={allDisabled}
							menu={{
								items,
								onClick: ({ key, domEvent }) => {
									domEvent.stopPropagation();
									handleMenu(node, key as NodeMenuKey);
								},
							}}
						>
							<Button
								type="text"
								size="small"
								icon={<MoreOutlined />}
								className="shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
								disabled={allDisabled}
								onClick={(event) => event.stopPropagation()}
							/>
						</Dropdown>
					</Tooltip>
				)}
			</span>
		);
	};

	/** 合并树 → antd Tree 数据（title 直接渲染，免去 titleRender 的节点查表） */
	const toAntdData = (nodes: ClientOrgTreeNode[]): AntdTreeNode[] =>
		nodes.map((node) => ({
			key: node.key,
			title: renderTitle(node),
			children: toAntdData(node.children),
		}));

	const handleDrop: TreeProps["onDrop"] = (info) => {
		if (!onDrop) return;
		// 虚拟根不是真实节点，落其上直接忽略
		if (
			String(info.dragNode.key) === ROOT_KEY ||
			String(info.node.key) === ROOT_KEY
		)
			return;
		// antd 的 dropPosition 是「相对落点节点顶部的像素偏移」，减去节点在 treeData 中的位置才是插前 / 插后
		const pos = info.node.pos.split("-");
		const dropOffset = info.dropPosition - Number(pos[pos.length - 1] ?? 0);
		onDrop({
			tree,
			dragKey: String(info.dragNode.key),
			dropKey: String(info.node.key),
			dropToGap: info.dropToGap,
			insertBefore: dropOffset < 0,
		});
	};

	const { rootItem } = props;

	/** 「全部」作为最顶级节点：组织整体挂在其下，选中即「不筛选」 */
	const treeData: AntdTreeNode[] = rootItem
		? [
				{
					key: ROOT_KEY,
					title: (
						<span className="font-medium text-foreground">
							{rootItem.label}
						</span>
					),
					children: toAntdData(tree),
				},
			]
		: toAntdData(tree);

	const selected = selectedKey ?? (rootItem ? ROOT_KEY : null);

	return (
		<div>
			<Tree
				className="p-2"
				blockNode
				defaultExpandAll
				draggable={canDrag ? { icon: false } : false}
				treeData={treeData}
				selectedKeys={selected ? [selected] : []}
				onSelect={(keys) => {
					const key = keys[0];
					if (key === undefined) return;
					if (String(key) === ROOT_KEY) {
						rootItem?.onSelect();
						return;
					}
					const node = findNode(tree, String(key));
					if (node) props.onSelect(node);
				}}
				onDrop={handleDrop}
			/>
			{tree.length === 0 && (
				<div className="px-4 pb-4 text-center text-sm text-foreground-tertiary">
					{props.emptyText ?? "暂无组织"}
				</div>
			)}
		</div>
	);
}
