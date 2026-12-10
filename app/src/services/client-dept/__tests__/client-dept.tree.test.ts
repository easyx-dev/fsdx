/**
 * 部门树纯函数测试：路径、层级、子树与树构建
 */

import { describe, expect, it } from "vitest";
import {
	buildDeptPath,
	buildDeptTree,
	collectSubtreeIds,
	computeDeptLevel,
	type DeptTreeNodeInput,
	formatDeptFullPath,
	isPathWithin,
} from "#/services/client-dept/client-dept.tree";

/** 部门行构造器 */
function row(overrides: Partial<DeptTreeNodeInput> & { id: string }) {
	return {
		orgId: "o-1",
		parentId: null,
		name: overrides.id,
		code: overrides.id,
		sortOrder: 0,
		path: `/${overrides.id}/`,
		...overrides,
	} as DeptTreeNodeInput;
}

describe("buildDeptPath", () => {
	it("组织内根级只含自身", () => {
		expect(buildDeptPath(null, "a")).toBe("/a/");
	});

	it("子部门拼接在父路径之后", () => {
		expect(buildDeptPath("/a/", "b")).toBe("/a/b/");
	});
});

describe("computeDeptLevel", () => {
	it("根级为 1 层", () => {
		expect(computeDeptLevel("/a/")).toBe(1);
	});

	it("按路径段数计层", () => {
		expect(computeDeptLevel("/a/b/c/")).toBe(3);
	});
});

describe("isPathWithin", () => {
	it("路径自身命中", () => {
		expect(isPathWithin("/a/", "/a/")).toBe(true);
	});

	it("后代路径命中", () => {
		expect(isPathWithin("/a/", "/a/b/")).toBe(true);
	});

	it("前缀相同但非同一段时不命中", () => {
		expect(isPathWithin("/a/", "/ab/")).toBe(false);
	});

	it("祖先路径不命中", () => {
		expect(isPathWithin("/a/b/", "/a/")).toBe(false);
	});
});

describe("buildDeptTree", () => {
	it("空输入返回空树", () => {
		expect(buildDeptTree([])).toEqual([]);
	});

	it("按 sortOrder 排序同级节点", () => {
		const tree = buildDeptTree([
			row({ id: "a", sortOrder: 2 }),
			row({ id: "b", sortOrder: 1 }),
		]);

		expect(tree.map((node) => node.id)).toEqual(["b", "a"]);
	});

	it("sortOrder 相同时按编码升序", () => {
		const tree = buildDeptTree([
			row({ id: "n2", code: "B", sortOrder: 1 }),
			row({ id: "n1", code: "A", sortOrder: 1 }),
		]);

		expect(tree.map((node) => node.code)).toEqual(["A", "B"]);
	});

	it("按 parentId 构建多层级嵌套并对子节点排序", () => {
		const tree = buildDeptTree([
			row({ id: "root", path: "/root/" }),
			row({ id: "c2", parentId: "root", sortOrder: 2, path: "/root/c2/" }),
			row({ id: "c1", parentId: "root", sortOrder: 1, path: "/root/c1/" }),
			row({ id: "gc", parentId: "c1", path: "/root/c1/gc/" }),
		]);

		expect(tree).toHaveLength(1);
		expect(tree[0]?.children.map((node) => node.id)).toEqual(["c1", "c2"]);
		expect(tree[0]?.children[0]?.children.map((node) => node.id)).toEqual([
			"gc",
		]);
	});

	it("父节点不在输入集中的行提升为根", () => {
		const tree = buildDeptTree([
			row({
				id: "orphan",
				parentId: "deleted-parent",
				path: "/deleted-parent/orphan/",
			}),
		]);

		expect(tree.map((node) => node.id)).toEqual(["orphan"]);
	});
});

describe("collectSubtreeIds", () => {
	const rows = [
		row({ id: "a", path: "/a/" }),
		row({ id: "b", parentId: "a", path: "/a/b/" }),
		row({ id: "c", parentId: "b", path: "/a/b/c/" }),
		row({ id: "d", path: "/d/" }),
	];

	it("含自身与全部后代", () => {
		expect(collectSubtreeIds(rows, "a")).toEqual(["a", "b", "c"]);
	});

	it("叶子节点只含自身", () => {
		expect(collectSubtreeIds(rows, "c")).toEqual(["c"]);
	});

	it("部门不存在时返回空数组", () => {
		expect(collectSubtreeIds(rows, "missing")).toEqual([]);
	});
});

describe("formatDeptFullPath", () => {
	const rows = [
		row({ id: "a", name: "研发部", path: "/a/" }),
		row({ id: "b", parentId: "a", name: "前端组", path: "/a/b/" }),
	];

	it("拼出上级 / 下级全路径", () => {
		expect(formatDeptFullPath(rows, "b")).toBe("研发部 / 前端组");
	});

	it("部门不存在时返回空串", () => {
		expect(formatDeptFullPath(rows, "missing")).toBe("");
	});
});
