/**
 * 客户端组织 Server Functions：组织架构树查询与组织 CRUD
 *
 * 组织架构树被组织管理页、部门管理页与客户端用户页（侧栏筛选）共用；
 * 组织 CRUD 同时被组织管理页与部门管理页的树节点菜单使用。
 */
import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import { getClientOrgTree } from "#/services/client-dept/client-dept.server";
import {
	clientOrgCreateSchema,
	clientOrgUpdateSchema,
} from "#/services/client-org/client-org.schemas";
import {
	createClientOrg,
	deleteClientOrg,
	getClientOrgBriefs,
	updateClientOrg,
} from "#/services/client-org/client-org.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { idSchema } from "#/validators/common.schemas";

const MODULE = "client-org";

/** 组织 → 部门合并树（含成员数、负责人与全路径） */
export const getClientOrgTreeSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_VIEW)])
	.handler(async () => getClientOrgTree());

/** 新建组织 */
export const createOrgSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_CREATE)])
	.validator(clientOrgCreateSchema)
	.handler(async ({ data, context }) => {
		const record = await createClientOrg(data);
		logCrud(context.user, MODULE, "create", {
			id: record.id,
			name: record.name,
		});
		return record;
	});

/** 更新组织 */
export const updateOrgSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_EDIT)])
	.validator(clientOrgUpdateSchema)
	.handler(async ({ data, context }) => {
		const record = await updateClientOrg(data.id, data);
		logCrud(context.user, MODULE, "update", {
			id: data.id,
			name: record?.name,
		});
		return record;
	});

/** 删除组织（软删除；组织下仍有部门时拒绝） */
export const deleteOrgSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.CLIENT_ORG_DELETE)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const [existing] = await getClientOrgBriefs([data.id]);
		const result = await deleteClientOrg(data.id);
		logCrud(context.user, MODULE, "delete", {
			id: data.id,
			name: existing?.name,
		});
		return result;
	});
