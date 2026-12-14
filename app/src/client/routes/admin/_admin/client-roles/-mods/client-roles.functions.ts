/**
 * 客户端角色管理路由共享 Server Function
 */
import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	type ClientOrgTreeNode,
	getClientOrgTree,
} from "#/services/client-dept/client-dept.server";
import {
	clientRoleCreateSchema,
	clientRoleListSchema,
	clientRoleUpdateSchema,
	idSchema,
} from "#/services/client-role/client-role.schemas";
import {
	createClientRole,
	deleteClientRole,
	getClientRoleList,
	updateClientRole,
} from "#/services/client-role/client-role.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";

/** 获取客户端角色列表（分页、筛选、排序） */
export const getClientRoleListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ROLE_VIEW)])
	.validator(clientRoleListSchema)
	.handler(async ({ data }) => getClientRoleList(data));

/** 数据范围选择所需的部门选项：只返回 id / 名称 / 层级，避免暴露成员与负责人明细 */
interface DeptOptionNode {
	id: string;
	name: string;
	code: string;
	kind: "org" | "dept";
	children: DeptOptionNode[];
}

function toDeptOptions(nodes: ClientOrgTreeNode[]): DeptOptionNode[] {
	return nodes.map((node) => ({
		id: node.id,
		name: node.name,
		code: node.code,
		kind: node.kind,
		children: toDeptOptions(node.children),
	}));
}

/**
 * 部门选项树（数据范围配置用）
 *
 * 权限沿用角色查看而非组织查看：配置数据范围必然要选部门，
 * 但不需要成员数 / 负责人等组织明细。
 */
export const getClientDeptOptionsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ROLE_VIEW)])
	.handler(async () => toDeptOptions(await getClientOrgTree()));

/** 创建客户端角色 */
export const createClientRoleSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ROLE_CREATE)])
	.validator(clientRoleCreateSchema)
	.handler(async ({ data, context }) => {
		const result = await createClientRole(data);
		logCrud(context.user, "client-role", "create", {
			id: result.id,
			name: result.name,
		});
		return result;
	});

/** 更新客户端角色 */
export const updateClientRoleSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ROLE_EDIT)])
	.validator(clientRoleUpdateSchema)
	.handler(async ({ data, context }) => {
		const result = await updateClientRole(data.id, data);
		logCrud(context.user, "client-role", "update", {
			id: data.id,
			name: result?.name,
		});
		return result;
	});

/** 删除客户端角色 */
export const deleteClientRoleSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ROLE_DELETE)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		await deleteClientRole(data.id);
		logCrud(context.user, "client-role", "delete", { id: data.id });
	});
