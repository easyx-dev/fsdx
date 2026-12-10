/**
 * 组织架构树的前端模型：antd Tree 数据映射与拖拽落点解析
 *
 * 服务端返回的「组织 → 部门」合并树在此转换成 antd 需要的形状；拖拽落点一律交给
 * 纯函数解析成「目标父 + 新同级顺序」，面板组件只负责把 antd 事件归一化成语义参数。
 */
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";

/** antd Tree 数据项：携带原始节点，titleRender 无需再按 key 查表 */
export interface OrgTreeItem {
	key: string;
	node: ClientOrgTreeNode;
	children: OrgTreeItem[];
}

/** 合并树 → antd Tree 数据项 */
export function toTreeItems(nodes: ClientOrgTreeNode[]): OrgTreeItem[] {
	return nodes.map((node) => ({
		key: node.key,
		node,
		children: toTreeItems(node.children),
	}));
}

/** TreeSelect 数据项：组织节点只作分组标题，不可选 */
export interface OrgTreeSelectNode {
	title: string;
	value: string;
	selectable: boolean;
	children?: OrgTreeSelectNode[];
}

/** 树数据的最小结构：完整组织树与精简部门选项均可传入 */
export interface OrgTreeSource {
	id: string;
	name: string;
	code: string;
	kind: "org" | "dept";
	children: OrgTreeSource[];
}

/** 合并树 → TreeSelect 数据（部门可选，组织不可选） */
export function toTreeSelectData(nodes: OrgTreeSource[]): OrgTreeSelectNode[] {
	return nodes.map((node) => ({
		title: node.kind === "org" ? `${node.name}（${node.code}）` : node.name,
		value: node.id,
		selectable: node.kind === "dept",
		children: toTreeSelectData(node.children),
	}));
}

/** 部门 id → 名称（组织节点不计入） */
export function flattenDeptNames(nodes: OrgTreeSource[]): Map<string, string> {
	const result = new Map<string, string>();
	const walk = (list: OrgTreeSource[]) => {
		for (const node of list) {
			if (node.kind === "dept") result.set(node.id, node.name);
			walk(node.children);
		}
	};
	walk(nodes);
	return result;
}

/** 按 key 深度优先查找节点 */
export function findNode(
	nodes: ClientOrgTreeNode[],
	key: string,
): ClientOrgTreeNode | null {
	for (const node of nodes) {
		if (node.key === key) return node;
		const hit = findNode(node.children, key);
		if (hit) return hit;
	}
	return null;
}

/** 节点所属同级列表：组织为根列表，部门为其父节点的 children */
function siblingsOf(
	tree: ClientOrgTreeNode[],
	node: ClientOrgTreeNode,
): ClientOrgTreeNode[] {
	if (node.kind === "org") return tree;
	if (node.parentId === null) return findNode(tree, node.orgId)?.children ?? [];
	return findNode(tree, node.parentId)?.children ?? [];
}

/** targetPath 是否落在 basePath 之内（含自身） */
export function isWithinPath(basePath: string, targetPath: string): boolean {
	return targetPath === basePath || targetPath.startsWith(basePath);
}

/**
 * 把被拖拽项插入同级顺序
 * anchorKey 为空表示追加到末尾（拖到节点内部）；否则插到锚点前 / 后
 */
function insertIntoOrder(
	existingKeys: string[],
	dragKey: string,
	anchorKey: string | null,
	insertBefore: boolean,
): string[] {
	const rest = existingKeys.filter((key) => key !== dragKey);
	if (!anchorKey) return [...rest, dragKey];
	const index = rest.indexOf(anchorKey);
	if (index < 0) return [...rest, dragKey];
	const cut = insertBefore ? index : index + 1;
	return [...rest.slice(0, cut), dragKey, ...rest.slice(cut)];
}

/** 拖拽落点解析结果 */
export type DropResolution =
	| { ok: true; kind: "org"; orderedIds: string[] }
	| {
			ok: true;
			kind: "dept";
			id: string;
			parentId: string | null;
			siblingOrderIds: string[];
	  }
	| { ok: false; reason: string };

/** 拖拽落点输入：antd 事件已归一化为语义参数 */
export interface DropInput {
	tree: ClientOrgTreeNode[];
	dragKey: string;
	dropKey: string;
	/** 是否落在节点之间的间隙（否则为落到节点内部） */
	dropToGap: boolean;
	/** 落点相对锚点是否偏上（间隙模式下用于决定插前还是插后） */
	insertBefore: boolean;
}

/**
 * 解析拖拽落点
 *
 * 规则：组织仅在同级换序；部门限本组织内移动，拖到节点内部成为其子部门并追加到末尾，
 * 拖到间隙则按锚点插入；跨组织、移入自身或自身下级一律拒绝。
 */
export function resolveOrgTreeDrop(input: DropInput): DropResolution {
	const { tree, dragKey, dropKey, dropToGap, insertBefore } = input;
	const dragNode = findNode(tree, dragKey);
	const dropNode = findNode(tree, dropKey);
	if (!dragNode || !dropNode) return { ok: false, reason: "未找到拖拽目标" };
	if (dragNode.key === dropNode.key) return { ok: false, reason: "位置未变化" };

	if (dragNode.kind === "org") {
		// 组织不承载部门，只能在组织层之间换序
		if (dropNode.kind !== "org" || !dropToGap)
			return { ok: false, reason: "组织只能在同级之间调整顺序" };
		return {
			ok: true,
			kind: "org",
			orderedIds: insertIntoOrder(
				tree.map((node) => node.key),
				dragNode.key,
				dropNode.key,
				insertBefore,
			),
		};
	}

	if (dropNode.orgId !== dragNode.orgId)
		return { ok: false, reason: "部门不支持跨组织移动" };

	if (dropNode.kind === "org") {
		// 拖到组织节点上 = 成为该组织的根级部门（追加到末尾，顺序可再拖拽调整）
		return {
			ok: true,
			kind: "dept",
			id: dragNode.id,
			parentId: null,
			siblingOrderIds: insertIntoOrder(
				dropNode.children.map((node) => node.key),
				dragNode.key,
				null,
				false,
			),
		};
	}

	if (
		dragNode.path &&
		dropNode.path &&
		isWithinPath(dragNode.path, dropNode.path)
	)
		return { ok: false, reason: "不能移入自身或其下级部门" };

	if (!dropToGap) {
		return {
			ok: true,
			kind: "dept",
			id: dragNode.id,
			parentId: dropNode.id,
			siblingOrderIds: insertIntoOrder(
				dropNode.children.map((node) => node.key),
				dragNode.key,
				null,
				false,
			),
		};
	}

	return {
		ok: true,
		kind: "dept",
		id: dragNode.id,
		parentId: dropNode.parentId,
		siblingOrderIds: insertIntoOrder(
			siblingsOf(tree, dropNode).map((node) => node.key),
			dragNode.key,
			dropNode.key,
			insertBefore,
		),
	};
}
