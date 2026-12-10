/**
 * 组织架构 Schema 验证测试：组织 / 部门 / 成员归属入参边界
 */
import { describe, expect, it } from "vitest";
import {
	clientDeptCreateSchema,
	clientDeptMoveSchema,
	clientDeptUpdateSchema,
} from "#/services/client-dept/client-dept.schemas";
import {
	clientOrgCreateSchema,
	clientOrgReorderSchema,
	clientOrgUpdateSchema,
} from "#/services/client-org/client-org.schemas";
import {
	clientUserCreateSchema,
	clientUserDeptMembersSchema,
	clientUserListSchema,
	clientUserPrimaryDeptSchema,
} from "#/services/client-user/client-user.schemas";

describe("clientOrgCreateSchema", () => {
	it("合法输入通过并去除名称首尾空格", () => {
		const result = clientOrgCreateSchema.safeParse({
			code: "HQ",
			name: "  总部  ",
		});
		expect(result.success).toBe(true);
		if (result.success) expect(result.data.name).toBe("总部");
	});

	it("编码含非法字符失败", () => {
		expect(
			clientOrgCreateSchema.safeParse({ code: "总部", name: "总部" }).success,
		).toBe(false);
	});

	it("编码为空失败", () => {
		expect(
			clientOrgCreateSchema.safeParse({ code: "", name: "总部" }).success,
		).toBe(false);
	});

	it("缺少名称失败", () => {
		expect(clientOrgCreateSchema.safeParse({ code: "HQ" }).success).toBe(false);
	});

	it("名称超过 50 字失败", () => {
		expect(
			clientOrgCreateSchema.safeParse({
				code: "HQ",
				name: "总".repeat(51),
			}).success,
		).toBe(false);
	});
});

describe("clientOrgUpdateSchema", () => {
	it("仅 id 通过（部分更新）", () => {
		expect(clientOrgUpdateSchema.safeParse({ id: "o-1" }).success).toBe(true);
	});

	it("缺少 id 失败", () => {
		expect(clientOrgUpdateSchema.safeParse({ name: "总部" }).success).toBe(
			false,
		);
	});
});

describe("clientOrgReorderSchema", () => {
	it("非空 id 数组通过", () => {
		expect(
			clientOrgReorderSchema.safeParse({ orderedIds: ["o-1", "o-2"] }).success,
		).toBe(true);
	});

	it("空数组失败", () => {
		expect(clientOrgReorderSchema.safeParse({ orderedIds: [] }).success).toBe(
			false,
		);
	});
});

describe("clientDeptCreateSchema", () => {
	it("根级部门（parentId 缺省）通过", () => {
		expect(
			clientDeptCreateSchema.safeParse({
				orgId: "o-1",
				code: "RD",
				name: "研发部",
			}).success,
		).toBe(true);
	});

	it("parentId 为 null 通过", () => {
		expect(
			clientDeptCreateSchema.safeParse({
				orgId: "o-1",
				parentId: null,
				code: "RD",
				name: "研发部",
			}).success,
		).toBe(true);
	});

	it("缺少 orgId 失败", () => {
		expect(
			clientDeptCreateSchema.safeParse({ code: "RD", name: "研发部" }).success,
		).toBe(false);
	});

	it("负责人可为 null", () => {
		expect(
			clientDeptCreateSchema.safeParse({
				orgId: "o-1",
				code: "RD",
				name: "研发部",
				leaderUserId: null,
			}).success,
		).toBe(true);
	});
});

describe("clientDeptUpdateSchema", () => {
	it("仅 id 通过（部分更新）", () => {
		expect(clientDeptUpdateSchema.safeParse({ id: "d-1" }).success).toBe(true);
	});

	it("排序权重越界失败", () => {
		expect(
			clientDeptUpdateSchema.safeParse({ id: "d-1", sortOrder: 10000 }).success,
		).toBe(false);
	});
});

describe("clientDeptMoveSchema", () => {
	it("换父到根级通过", () => {
		expect(
			clientDeptMoveSchema.safeParse({
				id: "d-1",
				parentId: null,
				siblingOrderIds: ["d-1", "d-2"],
			}).success,
		).toBe(true);
	});

	it("同级顺序为空失败", () => {
		expect(
			clientDeptMoveSchema.safeParse({
				id: "d-1",
				parentId: null,
				siblingOrderIds: [],
			}).success,
		).toBe(false);
	});
});

describe("clientUserListSchema（组织与部门筛选）", () => {
	it("组织 + 部门 + 含下级通过", () => {
		expect(
			clientUserListSchema.safeParse({
				orgId: "o-1",
				deptId: "d-1",
				includeSubDepts: true,
			}).success,
		).toBe(true);
	});

	it("含下级非布尔失败", () => {
		expect(
			clientUserListSchema.safeParse({ includeSubDepts: "true" }).success,
		).toBe(false);
	});
});

describe("clientUserCreateSchema（部门归属可选）", () => {
	const base = {
		username: "user",
		email: "user@example.com",
		password: "123456",
	};

	it("不带部门通过", () => {
		expect(clientUserCreateSchema.safeParse(base).success).toBe(true);
	});

	it("部门为空数组通过", () => {
		expect(
			clientUserCreateSchema.safeParse({ ...base, deptIds: [] }).success,
		).toBe(true);
	});

	it("多部门 + 主部门通过", () => {
		expect(
			clientUserCreateSchema.safeParse({
				...base,
				deptIds: ["d-1", "d-2"],
				primaryDeptId: "d-2",
			}).success,
		).toBe(true);
	});

	it("主部门可为 null", () => {
		expect(
			clientUserCreateSchema.safeParse({ ...base, primaryDeptId: null })
				.success,
		).toBe(true);
	});
});

describe("clientUserDeptMembersSchema", () => {
	it("批量成员通过", () => {
		expect(
			clientUserDeptMembersSchema.safeParse({
				deptId: "d-1",
				userIds: ["u-1", "u-2"],
			}).success,
		).toBe(true);
	});

	it("空用户列表失败", () => {
		expect(
			clientUserDeptMembersSchema.safeParse({ deptId: "d-1", userIds: [] })
				.success,
		).toBe(false);
	});
});

describe("clientUserPrimaryDeptSchema", () => {
	it("合法输入通过", () => {
		expect(
			clientUserPrimaryDeptSchema.safeParse({ userId: "u-1", deptId: "d-1" })
				.success,
		).toBe(true);
	});

	it("缺少部门失败", () => {
		expect(
			clientUserPrimaryDeptSchema.safeParse({ userId: "u-1" }).success,
		).toBe(false);
	});
});
