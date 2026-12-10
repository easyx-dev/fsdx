/**
 * 组织架构树拖拽落点解析测试：换序、换父、跨组织与非法落点
 */

import { describe, expect, it } from "vitest";
import {
	findNode,
	isWithinPath,
	resolveOrgTreeDrop,
	toTreeItems,
} from "#/client/components/admin/org-tree.model";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";

/** 合并树节点构造器 */
function node(partial: {
	key: string;
	kind: "org" | "dept";
	orgId?: string;
	parentId?: string | null;
	path?: string | null;
	children?: ClientOrgTreeNode[];
}): ClientOrgTreeNode {
	return {
		key: partial.key,
		kind: partial.kind,
		id: partial.key,
		orgId: partial.orgId ?? partial.key,
		name: partial.key,
		code: partial.key,
		parentId: partial.parentId ?? null,
		path: partial.path ?? null,
		sortOrder: 0,
		memberCount: 0,
		pathNames: partial.key,
		leaderUserId: null,
		leaderName: null,
		description: null,
		children: partial.children ?? [],
	};
}

/**
 * 测试用树：
 * 组织A(o-a)
 *   ├─ 研发部(d-rd, /d-rd/)
 *   │    └─ 前端组(d-fe, /d-rd/d-fe/)
 *   └─ 测试部(d-qa, /d-qa/)
 * 组织B(o-b)
 */
const deptTree: ClientOrgTreeNode[] = [
	node({
		key: "o-a",
		kind: "org",
		children: [
			node({
				key: "d-rd",
				kind: "dept",
				orgId: "o-a",
				path: "/d-rd/",
				children: [
					node({
						key: "d-fe",
						kind: "dept",
						orgId: "o-a",
						parentId: "d-rd",
						path: "/d-rd/d-fe/",
					}),
				],
			}),
			node({
				key: "d-qa",
				kind: "dept",
				orgId: "o-a",
				path: "/d-qa/",
			}),
		],
	}),
	node({ key: "o-b", kind: "org" }),
];

describe("toTreeItems", () => {
	it("保留层级并携带原始节点", () => {
		const items = toTreeItems(deptTree);

		expect(items).toHaveLength(2);
		expect(items[0]?.key).toBe("o-a");
		expect(items[0]?.node.kind).toBe("org");
		expect(items[0]?.children.map((item) => item.key)).toEqual([
			"d-rd",
			"d-qa",
		]);
		expect(items[0]?.children[0]?.children[0]?.key).toBe("d-fe");
	});

	it("空树返回空数组", () => {
		expect(toTreeItems([])).toEqual([]);
	});
});

describe("findNode", () => {
	it("命中深层节点", () => {
		expect(findNode(deptTree, "d-fe")?.parentId).toBe("d-rd");
	});

	it("未命中返回 null", () => {
		expect(findNode(deptTree, "missing")).toBeNull();
	});
});

describe("isWithinPath", () => {
	it("含自身", () => {
		expect(isWithinPath("/d-rd/", "/d-rd/")).toBe(true);
	});

	it("含后代", () => {
		expect(isWithinPath("/d-rd/", "/d-rd/d-fe/")).toBe(true);
	});

	it("非同枝不命中", () => {
		expect(isWithinPath("/d-rd/", "/d-qa/")).toBe(false);
	});
});

describe("resolveOrgTreeDrop", () => {
	it("组织同级换序（插到锚点之前）", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "o-b",
			dropKey: "o-a",
			dropToGap: true,
			insertBefore: true,
		});

		expect(result).toEqual({
			ok: true,
			kind: "org",
			orderedIds: ["o-b", "o-a"],
		});
	});

	it("组织换序（插到锚点之后）", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "o-a",
			dropKey: "o-b",
			dropToGap: true,
			insertBefore: false,
		});

		expect(result).toEqual({
			ok: true,
			kind: "org",
			orderedIds: ["o-b", "o-a"],
		});
	});

	it("组织拖到部门内部被拒", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "o-b",
			dropKey: "d-rd",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toMatchObject({
			ok: false,
			reason: "组织只能在同级之间调整顺序",
		});
	});

	it("部门同级换序", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-qa",
			dropKey: "d-rd",
			dropToGap: true,
			insertBefore: true,
		});

		expect(result).toEqual({
			ok: true,
			kind: "dept",
			id: "d-qa",
			parentId: null,
			siblingOrderIds: ["d-qa", "d-rd"],
		});
	});

	it("部门拖到节点内部成为其子部门", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-qa",
			dropKey: "d-rd",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toEqual({
			ok: true,
			kind: "dept",
			id: "d-qa",
			parentId: "d-rd",
			siblingOrderIds: ["d-fe", "d-qa"],
		});
	});

	it("部门拖到组织节点上成为组织根级", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-fe",
			dropKey: "o-a",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toEqual({
			ok: true,
			kind: "dept",
			id: "d-fe",
			parentId: null,
			siblingOrderIds: ["d-rd", "d-qa", "d-fe"],
		});
	});

	it("跨组织移动被拒", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-qa",
			dropKey: "o-b",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toMatchObject({
			ok: false,
			reason: "部门不支持跨组织移动",
		});
	});

	it("移入自身被拒", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-rd",
			dropKey: "d-rd",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toMatchObject({ ok: false, reason: "位置未变化" });
	});

	it("移入自身下级被拒", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-rd",
			dropKey: "d-fe",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toMatchObject({
			ok: false,
			reason: "不能移入自身或其下级部门",
		});
	});

	it("锚点缺失时追加到末尾", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "d-fe",
			dropKey: "d-qa",
			dropToGap: false,
			insertBefore: false,
		});

		expect(result).toMatchObject({
			ok: true,
			parentId: "d-qa",
			siblingOrderIds: ["d-fe"],
		});
	});

	it("拖拽目标不在树中时拒绝", () => {
		const result = resolveOrgTreeDrop({
			tree: deptTree,
			dragKey: "missing",
			dropKey: "o-a",
			dropToGap: true,
			insertBefore: true,
		});

		expect(result).toMatchObject({ ok: false, reason: "未找到拖拽目标" });
	});
});
