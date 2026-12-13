/**
 * 员工门户「表单管理」Server Functions：定义 / 设计 / 权限 / 打印模板 / 自动化 / AI
 *
 * 与管理端运维页面的差异只有身份来源：这里全部走客户端认证 + 客户端权限码
 * （`clientPermGuard`），管理员在「客户端角色」中授权后才可操作。
 * 服务端仍是唯一权威：字段权限、历史快照与版本递增都在服务层完成。
 */

import {
	formSchema as formSchemaValidator,
	parseFormSchema,
} from "@fsdx/form-engine/schema";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientPermGuard } from "#/middleware/client-auth";
import { CLIENT_PERMISSIONS } from "#/permissions/client-permissions";
import { getAllClientRoles } from "#/services/client-role/client-role.server";
import {
	deleteAutomation,
	listAutomations,
	saveAutomation,
	setAutomationEnabled,
} from "#/services/form-engine/form-automation.server";
import {
	createFormDefinition,
	deleteFormDefinition,
	getFormDefinition,
	listFormDefinitions,
	updateFormDefinitionMetadata,
} from "#/services/form-engine/form-definition.server";
import {
	listDataPermissions,
	listFieldPermissions,
	saveDataPermissions,
	saveFieldPermissions,
} from "#/services/form-engine/form-permission.server";
import {
	deletePrintTemplate,
	listPrintTemplates,
	savePrintTemplate,
} from "#/services/form-engine/form-print.server";
import {
	listFormDefinitionVersions,
	publishFormDefinition,
	saveFormDraft,
	switchFormDefinitionVersion,
	unpublishFormDefinition,
} from "#/services/form-engine/form-version.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { idSchema } from "#/validators/common.schemas";

const MODULE = "form-engine";

/** 客户端操作者审计口径 */
function logPortal(
	ctx: { userId: string; username: string },
	action: string,
	target?: { id?: string; name?: string },
): void {
	logCrud({ id: ctx.userId, username: ctx.username }, MODULE, action, target, {
		operatorType: "client",
	});
}

/** 表单定义列表（管理视角：含草稿与未发布） */
export const listManageFormsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(
		z.object({
			keyword: z.string().optional(),
			page: z.number().int().min(1).optional(),
			pageSize: z.number().int().min(1).max(100).optional(),
		}),
	)
	.handler(async ({ data }) => listFormDefinitions(data));

/** 表单定义详情（含 schema 与全部编码，供设计器跨表单引用） */
export const getManageFormSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(idSchema)
	.handler(async ({ data }) => {
		const definition = await getFormDefinition(data.id);
		if (!definition) throw new Error("表单不存在或已删除");
		const codes = await listFormDefinitions({ pageSize: 100 });
		return {
			definition,
			availableFormCodes: codes.records.map((row) => row.code),
		};
	});

/** 新建表单定义（仅元数据 + 初始草稿 v1，未发布） */
export const createManageFormSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(
		z.object({
			code: z.string().trim().min(2).max(64),
			name: z.string().trim().min(1).max(100),
			description: z.string().max(500).optional(),
			schema: formSchemaValidator,
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await createFormDefinition(data, context.userId);
		logPortal(context, "create_definition", {
			id: record.id,
			name: record.name,
		});
		return record;
	});

/** 更新定义元数据（名称 / 说明 / 排序），不触碰发布版本与草稿 */
export const updateManageFormSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(
		z.object({
			id: z.uuid(),
			name: z.string().trim().min(1).max(100).optional(),
			description: z.string().max(500).nullable().optional(),
			sortOrder: z.number().int().optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await updateFormDefinitionMetadata(data);
		logPortal(context, "update_definition", {
			id: record.id,
			name: record.name,
		});
		return record;
	});

/** 保存草稿（只做结构校验，不升版本、不影响线上） */
export const saveManageFormDraftSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(
		z.object({
			id: z.uuid(),
			schema: formSchemaValidator,
			aiPrompt: z.string().max(4000).optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await saveFormDraft(data, context.userId);
		logPortal(context, "save_draft", { id: record.id, name: record.name });
		return record;
	});

/** 发布：草稿或画布内容固化为不可变版本并上线 */
export const publishManageFormSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(
		z.object({
			id: z.uuid(),
			schema: formSchemaValidator.optional(),
			aiPrompt: z.string().max(4000).optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await publishFormDefinition(data, context.userId);
		logPortal(context, "publish", { id: record.id, name: record.name });
		return record;
	});

/** 下架（保留发布版本与草稿） */
export const unpublishManageFormSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const record = await unpublishFormDefinition(data.id);
		logPortal(context, "unpublish", { id: record.id, name: record.name });
		return record;
	});

/** 版本切换：把发布版本载入为草稿，不直接改线上 */
export const switchManageFormVersionSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(z.object({ id: z.uuid(), version: z.number().int().min(1) }))
	.handler(async ({ data, context }) => {
		const record = await switchFormDefinitionVersion(data, context.userId);
		logPortal(context, "switch_version", { id: data.id });
		return record;
	});

/** 版本列表 */
export const listManageFormVersionsSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(idSchema)
	.handler(async ({ data }) => listFormDefinitionVersions(data.id));

/** 删除定义 */
export const deleteManageFormSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const result = await deleteFormDefinition(data.id);
		logPortal(context, "delete_definition", { id: data.id });
		return result;
	});

/** 权限配置初始化：字段清单 + 字段/数据权限 + 可选角色 */
export const getManageFormPermissionInitSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_PERMISSION)])
	.validator(idSchema)
	.handler(async ({ data }) => {
		const definition = await getFormDefinition(data.id);
		if (!definition) throw new Error("表单不存在或已删除");
		const parsed = parseFormSchema(definition.schema);
		if (!parsed.ok) throw new Error("表单定义已损坏，无法配置权限");
		const [fieldPermissions, dataPermissions, roles] = await Promise.all([
			listFieldPermissions(data.id),
			listDataPermissions(data.id),
			getAllClientRoles(),
		]);
		return {
			definition,
			fields: parsed.schema.fields.map((field) => ({
				key: field.key,
				label: field.label,
				type: field.type,
			})),
			fieldPermissions,
			dataPermissions,
			roles: roles.map((role) => ({ id: role.id, name: role.name })),
		};
	});

/** 保存字段级权限 */
export const saveManageFieldPermissionsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_PERMISSION)])
	.validator(
		z.object({
			definitionId: z.uuid(),
			items: z.array(
				z.object({
					roleId: z.uuid(),
					fieldKey: z.string().min(1),
					access: z.enum(["read", "write", "hidden"]),
				}),
			),
		}),
	)
	.handler(async ({ data, context }) => {
		await saveFieldPermissions(data);
		logPortal(context, "save_field_permission", { id: data.definitionId });
		return true;
	});

/** 保存数据权限 */
export const saveManageDataPermissionsSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_PERMISSION)])
	.validator(
		z.object({
			definitionId: z.uuid(),
			items: z.array(
				z.object({
					roleId: z.uuid(),
					scope: z.enum([
						"all",
						"dept",
						"dept_and_children",
						"self",
						"custom_depts",
					]),
					customDeptIds: z.array(z.uuid()).optional(),
				}),
			),
		}),
	)
	.handler(async ({ data, context }) => {
		await saveDataPermissions(data);
		logPortal(context, "save_data_permission", { id: data.definitionId });
		return true;
	});

/** 打印模板列表 */
export const listManagePrintTemplatesSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(idSchema)
	.handler(async ({ data }) => listPrintTemplates(data.id));

/** 打印模板保存 */
export const saveManagePrintTemplateSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(
		z.object({
			id: z.uuid().optional(),
			definitionId: z.uuid(),
			name: z.string().trim().min(1).max(100),
			content: z.json(),
			paperSize: z.string().optional(),
			margin: z.string().optional(),
			isDefault: z.boolean().optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await savePrintTemplate({
			...data,
			content: data.content as never,
		});
		logPortal(context, "save_print_template", {
			id: record.id,
			name: record.name,
		});
		return record;
	});

/** 打印模板删除 */
export const deleteManagePrintTemplateSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_MANAGE)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		const result = await deletePrintTemplate(data.id);
		logPortal(context, "delete_print_template", { id: data.id });
		return result;
	});

/** 自动化列表 */
export const listManageAutomationsSFn = createServerFn({ method: "GET" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AUTOMATION)])
	.validator(idSchema)
	.handler(async ({ data }) => listAutomations(data.id));

/** 自动化保存 */
export const saveManageAutomationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AUTOMATION)])
	.validator(
		z.object({
			id: z.uuid().optional(),
			definitionId: z.uuid(),
			name: z.string().trim().min(1).max(100),
			trigger: z.enum(["on_create", "on_update", "schedule", "on_import"]),
			triggerFields: z.array(z.string()).optional(),
			condition: z.string().optional(),
			cron: z.string().optional(),
			actions: z.array(
				z.object({
					type: z.enum([
						"notify",
						"webhook",
						"update_record",
						"assign",
						"run_formula",
						"ai_action",
					]),
					config: z.json(),
				}),
			),
			isEnabled: z.boolean().optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await saveAutomation({
			...data,
			actions: data.actions as never,
		});
		logPortal(context, "save_automation", { id: record.id, name: record.name });
		return record;
	});

/** 自动化启停 */
export const setManageAutomationEnabledSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AUTOMATION)])
	.validator(z.object({ id: z.uuid(), isEnabled: z.boolean() }))
	.handler(async ({ data, context }) => {
		await setAutomationEnabled(data.id, data.isEnabled);
		logPortal(
			context,
			data.isEnabled ? "enable_automation" : "disable_automation",
			{
				id: data.id,
			},
		);
		return true;
	});

/** 自动化删除 */
export const deleteManageAutomationSFn = createServerFn({ method: "POST" })
	.middleware([clientPermGuard(CLIENT_PERMISSIONS.FORM_ENGINE_AUTOMATION)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		await deleteAutomation(data.id);
		logPortal(context, "delete_automation", { id: data.id });
		return true;
	});
