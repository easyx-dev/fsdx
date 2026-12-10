/**
 * 部门树纯函数工具：路径计算、同级排序、树构建与子树判定
 *
 * 物化路径格式 `/祖先id/…/自身id/`（uuid 段、含自身、尾部斜杠），故前缀匹配即子树、
 * 段数即层级。不依赖 DB，便于就近单测。
 */

/** 树运算所需的最小部门字段（DB 行与缓存行均可直接传入） */
export interface DeptTreeNodeInput {
	id: string;
	orgId: string;
	parentId: string | null;
	name: string;
	code: string;
	sortOrder: number;
	path: string;
}

/** 部门树节点 */
export interface DeptTreeNode extends DeptTreeNodeInput {
	children: DeptTreeNode[];
}

/** 计算部门路径：父路径为空表示组织内根级 */
export function buildDeptPath(parentPath: string | null, id: string): string {
	return `${parentPath ?? "/"}${id}/`;
}

/** 由物化路径推导层级（根级为 1） */
export function computeDeptLevel(path: string): number {
	return path.split("/").filter(Boolean).length;
}

/**
 * 判断 targetPath 是否落在 basePath 之内（含自身）
 * 路径恒以 `/` 结尾，前缀匹配不会出现 `/a/` 命中 `/ab/` 的误判
 */
export function isPathWithin(basePath: string, targetPath: string): boolean {
	return targetPath === basePath || targetPath.startsWith(basePath);
}

/**
 * 同级排序：sortOrder 优先，同权重按编码升序
 * 编码是组织内唯一的 ASCII 标识，以此兜底可比按本地化名称排序得到更稳定的顺序
 */
function compareDeptSiblings(
	a: DeptTreeNodeInput,
	b: DeptTreeNodeInput,
): number {
	if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
	return a.code < b.code ? -1 : a.code > b.code ? 1 : 0;
}

/**
 * 构建部门树
 * 父节点不在输入集中的行（如父部门已被软删）提升为根，避免整枝从树中消失
 */
export function buildDeptTree(rows: DeptTreeNodeInput[]): DeptTreeNode[] {
	const nodeMap = new Map<string, DeptTreeNode>(
		rows.map((row) => [row.id, { ...row, children: [] }]),
	);
	const roots: DeptTreeNode[] = [];

	for (const row of rows) {
		const node = nodeMap.get(row.id);
		if (!node) continue;
		const parent = row.parentId ? nodeMap.get(row.parentId) : undefined;
		if (parent) parent.children.push(node);
		else roots.push(node);
	}

	const sortRecursively = (nodes: DeptTreeNode[]): DeptTreeNode[] => {
		nodes.sort(compareDeptSiblings);
		for (const node of nodes) sortRecursively(node.children);
		return nodes;
	};
	return sortRecursively(roots);
}

/** 收集某部门及其全部后代 id（部门不在输入集中时返回空数组） */
export function collectSubtreeIds(
	rows: DeptTreeNodeInput[],
	deptId: string,
): string[] {
	const target = rows.find((row) => row.id === deptId);
	if (!target) return [];
	return rows
		.filter((row) => isPathWithin(target.path, row.path))
		.map((row) => row.id);
}

/** 拼出部门全路径名称（上级 / 下级），供界面标识当前部门位置 */
export function formatDeptFullPath(
	rows: DeptTreeNodeInput[],
	deptId: string,
): string {
	const target = rows.find((row) => row.id === deptId);
	if (!target) return "";
	const nameMap = new Map(rows.map((row) => [row.id, row.name]));
	return target.path
		.split("/")
		.filter(Boolean)
		.map((id) => nameMap.get(id))
		.filter((name): name is string => !!name)
		.join(" / ");
}
