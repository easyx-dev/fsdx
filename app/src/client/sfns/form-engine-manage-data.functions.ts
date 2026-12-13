/**
 * 员工门户「表单数据管理」Server Functions：列表 / 统计 / 导出 / 代填 / 删除 / 打印 / 视图 / 导入
 *
 * 全部需要 `form-engine:data`（导入另需 `form-engine:import`）；数据范围按其客户端角色叠加，
 * 与「我的数据」的本人过滤不同——这里是有权限的管理视角，但绝不是无约束全量。
 */

import { formQuerySchema } from "@fsdx/form-engine/schema";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientPermGuard } from "#/middleware/client-auth";
import { CLIENT_PERMISSIONS } from "#/permissions/client-permissions";
import { getFormDefinition } from "#/services/form-engine/form-definition.server";
import { handleInstanceDeleted } from "#/services/form-engine/form-hooks.server";
import {
	commitImport,
	MAX_IMPORT_ROWS,
	parseImportSheet,
	previewImport,
	suggestColumnMapping,
} from "#/services/form-engine/form-import.server";
import {
	deleteFormInstance,
	getFormInstance,
} from "#/services/form-engine/form-instance.server";
import {
	exportManageInstances,
	getManageDataInit,
	listManageInstances,
	runManageAnalytics,
	submitManageInstance,
} from "#/services/form-engine/form-manage-data.server";
import { resolveFieldAccessMap } from "#/services/form-engine/form-permission.server";
import {
	renderClientPrint,
	resolveClientFormActor,
} from "#/services/form-engine/form-portal.server";
import {
	deleteFormDataView,
	saveFormDataView,
} from "#/services/form-engine/form-view.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { idSchema } from "#/validators/common.schemas";

const MODULE = "form-engine";

/**
 * 导入表结构：单元格限长、列数与行数上限
 *
 * 服务层（parse / preview / commit）另有同口径守卫，这里只做入口的请求体约束，
 * 防止超大载荷在解析前就占满内存。
 */
const importSheetSchema = z.object({
	headers: z.array(z.string().max(200)).max(500),
	rows: z
		.array(
			z.array(
				z.union([z.string().max(10_000), z.number(), z.boolean(), z.null()]),
			),
		)
		.max(MAX_IMPORT_ROWS),
});

/** 上传内容：CSV 文本与 XLSX base64 各限 10MB */
const IMPORT_MAX_UPLOAD = 10_000_000;

function logPortal(
	ctx: { userId: string; username: string },
	action: string,
	target?: { id?: string; name?: string },
): void {
	logCrud({ id: ctx.userId, username: ctx.username }, MODULE, action, target, {
		operatorType: "client",
	});
}

/** 数据页初始化：定义 + 空白数据 + 命名视图 + 字段权限 */
export const getManageDataInitSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(idSchema)
	.handler(async ({ data, context }) =>
		getManageDataInit({ definitionId: data.id, userId: context.userId }),
	);

/** 管理视角列表：叠加当前用户的数据范围，派生字段现算 */
export const listManageInstancesSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(
		z.object({
			definitionId: z.uuid(),
			query: formQuerySchema.optional(),
		}),
	)
	.handler(async ({ data, context }) =>
		listManageInstances({
			definitionId: data.definitionId,
			query: data.query,
			userId: context.userId,
		}),
	);

/** 导出（上限 1 万行），同样叠加数据范围 */
export const exportManageInstancesSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(
		z.object({ definitionId: z.uuid(), query: formQuerySchema.optional() }),
	)
	.handler(async ({ data, context }) => {
		const result = await exportManageInstances({
			definitionId: data.definitionId,
			query: data.query,
			userId: context.userId,
		});
		logPortal(context, "export", { id: data.definitionId });
		return result;
	});

/** 统计（维度分组 + 指标聚合），叠加数据范围 */
export const runManageAnalyticsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(z.object({ definitionId: z.uuid(), query: formQuerySchema }))
	.handler(async ({ data, context }) =>
		runManageAnalytics({
			definitionId: data.definitionId,
			query: data.query,
			userId: context.userId,
		}),
	);

/** 代填/修改实例（管理视角，仍以当前用户作为提交人） */
export const submitManageInstanceSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(
		z.object({
			definitionId: z.uuid(),
			id: z.uuid().optional(),
			data: z.record(z.string(), z.json()),
			status: z.enum(["draft", "submitted"]),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await submitManageInstance({
			...data,
			userId: context.userId,
		});
		logPortal(
			context,
			data.status === "draft"
				? "save_draft"
				: data.id
					? "update_instance"
					: "create_instance",
			{ id: record.id },
		);
		return record;
	});

/** 删除实例（同时清理自动生成的待办） */
export const deleteManageInstanceSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const instance = await getFormInstance(data.id);
		if (!instance) throw new Error("实例不存在或已删除");
		await deleteFormInstance(data.id);
		await handleInstanceDeleted(data.id);
		logPortal(context, "delete_instance", { id: data.id });
		return true;
	});

/** 打印：按管理视角的可见性与字段权限渲染 */
export const renderManagePrintSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(
		z.object({ instanceId: z.uuid(), templateId: z.uuid().optional() }),
	)
	.handler(async ({ data, context }) => {
		const result = await renderClientPrint({
			instanceId: data.instanceId,
			userId: context.userId,
			templateId: data.templateId,
		});
		logPortal(context, "print", { id: data.instanceId });
		return result;
	});

/** 命名视图保存（整表配置，管理视角） */
export const saveManageDataViewSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(
		z.object({
			id: z.uuid().optional(),
			definitionId: z.uuid(),
			name: z.string().trim().min(1).max(100),
			viewType: z.enum(["table", "kanban", "calendar", "gallery", "analytics"]),
			query: formQuerySchema,
			viewConfig: z.record(z.string(), z.json()).optional(),
			isDefault: z.boolean().optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await saveFormDataView({
			...data,
			createdBy: context.userId,
		});
		logPortal(context, "save_view", { id: record.id, name: record.name });
		return record;
	});

/** 命名视图删除 */
export const deleteManageDataViewSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_DATA)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const result = await deleteFormDataView(data.id);
		logPortal(context, "delete_view", { id: data.id });
		return result;
	});

/** 导入：解析上传内容（CSV 文本 / XLSX base64） */
export const parseManageSheetSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_IMPORT)])
	.validator(
		z.object({
			format: z.enum(["csv", "xlsx"]),
			text: z.string().max(IMPORT_MAX_UPLOAD).optional(),
			base64: z.string().max(IMPORT_MAX_UPLOAD).optional(),
		}),
	)
	.handler(async ({ data }) => {
		const buffer = data.base64
			? new Uint8Array(Buffer.from(data.base64, "base64"))
			: undefined;
		return parseImportSheet({
			format: data.format,
			text: data.text,
			buffer,
		});
	});

/** 导入预览：列映射建议 + 逐行校验 */
export const previewManageImportSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_IMPORT)])
	.validator(
		z.object({
			definitionId: z.uuid(),
			sheet: importSheetSchema,
			mapping: z.record(z.string(), z.string()).optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const definition = await getFormDefinition(data.definitionId);
		if (!definition) throw new Error("表单不存在或已删除");
		const mapping =
			data.mapping ??
			suggestColumnMapping(definition.schema, data.sheet.headers);
		const actor = await resolveClientFormActor(context.userId);
		const fieldAccess = await resolveFieldAccessMap({
			definitionId: data.definitionId,
			roleIds: actor.roleIds,
		});
		const preview = await previewImport({
			definitionId: data.definitionId,
			sheet: data.sheet as never,
			mapping,
			fieldAccess,
			person: {
				userId: context.userId,
				deptId: actor.primaryDeptId,
				leaderId: actor.leaderId,
			},
		});
		return { mapping, preview };
	});

/** 导入提交 */
export const commitManageImportSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_IMPORT)])
	.validator(
		z.object({
			definitionId: z.uuid(),
			sheet: importSheetSchema,
			mapping: z.record(z.string(), z.string()),
		}),
	)
	.handler(async ({ data, context }) => {
		const actor = await resolveClientFormActor(context.userId);
		const fieldAccess = await resolveFieldAccessMap({
			definitionId: data.definitionId,
			roleIds: actor.roleIds,
		});
		const result = await commitImport({
			definitionId: data.definitionId,
			sheet: data.sheet,
			mapping: data.mapping,
			actor: { userId: context.userId, kind: "client" },
			fieldAccess,
			person: {
				userId: context.userId,
				deptId: actor.primaryDeptId,
				leaderId: actor.leaderId,
			},
		});
		logPortal(context, "import", { id: data.definitionId });
		return result;
	});
