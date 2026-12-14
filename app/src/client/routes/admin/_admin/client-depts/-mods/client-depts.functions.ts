/**
 * 客户端部门管理页 Server Functions：部门 CRUD / 移动、组织换序与部门成员归属调整
 *
 * 权限划分：部门结构与成员归属统一归 `client-org:*`（语义已覆盖「查看组织架构与部门成员」），
 * 故成员列表与用户搜索沿用 `client-org:view`。
 */
import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	clientDeptCreateSchema,
	clientDeptMoveSchema,
	clientDeptUpdateSchema,
} from "#/services/client-dept/client-dept.schemas";
import {
	createClientDept,
	deleteClientDept,
	getClientDeptBriefs,
	moveClientDept,
	updateClientDept,
} from "#/services/client-dept/client-dept.server";
import { clientOrgReorderSchema } from "#/services/client-org/client-org.schemas";
import { reorderClientOrgs } from "#/services/client-org/client-org.server";
import {
	clientUserDeptMembersSchema,
	clientUserListSchema,
	clientUserPrimaryDeptSchema,
} from "#/services/client-user/client-user.schemas";
import {
	assignUsersToDept,
	getClientUserList,
	removeUsersFromDept,
	setUserPrimaryDept,
} from "#/services/client-user/client-user.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { idSchema } from "#/validators/common.schemas";

const MODULE = "client-org";

/** 新建部门（parentId 为空即组织内根级部门） */
export const createDeptSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_CREATE)])
	.validator(clientDeptCreateSchema)
	.handler(async ({ data, context }) => {
		const record = await createClientDept(data);
		logCrud(context.user, MODULE, "create", {
			id: record.id,
			name: record.name,
		});
		return record;
	});

/** 更新部门 */
export const updateDeptSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientDeptUpdateSchema)
	.handler(async ({ data, context }) => {
		const record = await updateClientDept(data.id, data);
		logCrud(context.user, MODULE, "update", {
			id: data.id,
			name: record?.name,
		});
		return record;
	});

/** 删除部门（软删除，有子部门或成员时拒绝） */
export const deleteDeptSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_DELETE)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const [existing] = await getClientDeptBriefs([data.id]);
		const result = await deleteClientDept(data.id);
		logCrud(context.user, MODULE, "delete", {
			id: data.id,
			name: existing?.name,
		});
		return result;
	});

/** 拖拽移动部门：换父 + 目标父下的同级顺序一次落库 */
export const moveDeptSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientDeptMoveSchema)
	.handler(async ({ data, context }) => {
		const [existing] = await getClientDeptBriefs([data.id]);
		await moveClientDept(data);
		logCrud(
			context.user,
			MODULE,
			"move",
			{ id: data.id, name: existing?.name },
			{ detail: { parentId: data.parentId } },
		);
	});

/** 组织同级换序（拖拽） */
export const reorderOrgsSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientOrgReorderSchema)
	.handler(async ({ data, context }) => {
		await reorderClientOrgs(data.orderedIds);
		logCrud(context.user, MODULE, "reorder_org", undefined, {
			detail: { orderedIds: data.orderedIds },
		});
	});

/** 部门成员列表（组织看全组织、部门看该部门并可含下级） */
export const getMemberListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_VIEW)])
	.validator(clientUserListSchema)
	.handler(async ({ data }) => getClientUserList(data));

/** 添加成员弹窗：按关键词搜索用户（精简字段） */
export const searchUsersSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_VIEW)])
	.validator(clientUserListSchema)
	.handler(async ({ data }) => {
		const result = await getClientUserList({
			keyword: data.keyword,
			page: 1,
			pageSize: 20,
		});
		return result.records.map((record) => ({
			id: record.id,
			username: record.username,
			email: record.email,
			deptNames: record.deptNames,
		}));
	});

/** 批量把用户加入部门 */
export const assignMembersSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientUserDeptMembersSchema)
	.handler(async ({ data, context }) => {
		const result = await assignUsersToDept(data.deptId, data.userIds);
		logCrud(
			context.user,
			MODULE,
			"assign_members",
			{ id: data.deptId },
			{ detail: { userIds: data.userIds, added: result.added } },
		);
		return result;
	});

/** 批量把用户移出部门（主部门自动升为剩余最早的一个） */
export const removeMembersSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientUserDeptMembersSchema)
	.handler(async ({ data, context }) => {
		const result = await removeUsersFromDept(data.deptId, data.userIds);
		logCrud(
			context.user,
			MODULE,
			"remove_members",
			{ id: data.deptId },
			{ detail: { userIds: data.userIds, removed: result.removed } },
		);
		return result;
	});

/** 切换用户主部门 */
export const setPrimaryDeptSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientUserPrimaryDeptSchema)
	.handler(async ({ data, context }) => {
		await setUserPrimaryDept(data.userId, data.deptId);
		logCrud(
			context.user,
			MODULE,
			"set_primary_dept",
			{ id: data.userId },
			{ detail: { deptId: data.deptId } },
		);
	});
