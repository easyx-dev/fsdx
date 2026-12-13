/**
 * 员工门户 Server Functions：客户端用户读/填/提交/打印自己的表单
 *
 * 与管理端 SFn 的关键差异：只做 `clientAuthGuard`（登录校验），不引入客户端功能权限码；
 * 所有字段级/数据级限制由服务层按当前用户的角色计算后下发，前端只消费结果。
 * 写操作以 operatorType="client" 落审计，便于与管理端操作区分。
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientAuthGuard } from "#/middleware/client-auth";
import { listPublishedFormDefinitions } from "#/services/form-engine/form-definition.server";
import { formInstanceSaveSchema } from "#/services/form-engine/form-engine.schemas";
import {
	getClientInstanceDetail,
	getPortalDraft,
	getPortalFormInit,
	listClientInstances,
	listPortalForms,
	renderClientPrint,
	saveClientDraft,
	submitClientForm,
} from "#/services/form-engine/form-portal.server";
import {
	APP_REFERENCE_SOURCES,
	resolveReferenceLabels,
} from "#/services/form-engine/form-reference.server";
import {
	listTodosForClient,
	setTodoStatusForClient,
} from "#/services/todo/todo.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";
import { idSchema } from "#/validators/common.schemas";

const MODULE = "form-engine";

/** 客户端操作者的审计口径（与 admin 的 logCrud 区分） */
function logPortal(
	ctx: { userId: string; username: string },
	action: string,
	target?: { id?: string; name?: string },
): void {
	logCrud({ id: ctx.userId, username: ctx.username }, MODULE, action, target, {
		operatorType: "client",
	});
}

/** 表单中心：已发布表单清单 */
export const listPortalFormsSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(z.object({ keyword: z.string().optional() }).optional())
	.handler(async ({ data }) => listPortalForms(data?.keyword));

/** 填写页初始化：定义 + 空白数据 + 字段权限 */
export const getPortalFormSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(idSchema)
	.handler(async ({ data, context }) =>
		getPortalFormInit({ definitionId: data.id, userId: context.userId }),
	);

/** 续填草稿：仅本人的草稿 */
export const getPortalDraftSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(z.object({ instanceId: z.uuid("记录 id 不合法") }))
	.handler(async ({ data, context }) =>
		getPortalDraft({ instanceId: data.instanceId, userId: context.userId }),
	);

/** 保存草稿 */
export const savePortalDraftSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(formInstanceSaveSchema)
	.handler(async ({ data, context }) => {
		if (data.status !== "draft") throw new Error("草稿接口只接受 draft 状态");
		const record = await saveClientDraft({
			definitionId: data.definitionId,
			id: data.id,
			data: data.data,
			userId: context.userId,
		});
		logPortal(context, "save_draft", { id: record.id });
		return record;
	});

/** 提交表单（单一提交入口，提交后同步待办与自动化） */
export const submitPortalFormSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(formInstanceSaveSchema)
	.handler(async ({ data, context }) => {
		if (data.status !== "submitted") {
			throw new Error("提交接口只接受 submitted 状态");
		}
		const record = await submitClientForm({
			definitionId: data.definitionId,
			id: data.id,
			data: data.data,
			userId: context.userId,
		});
		logPortal(context, data.id ? "update_instance" : "create_instance", {
			id: record.id,
		});
		return record;
	});

/** 我的数据：仅本人提交的记录 */
export const listPortalInstancesSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			definitionId: z.uuid().optional(),
			page: z.number().int().min(1).optional(),
			pageSize: z.number().int().min(1).max(100).optional(),
		}),
	)
	.handler(async ({ data, context }) =>
		listClientInstances({ userId: context.userId, ...data }),
	);

/** 记录详情：可见性校验 + hidden 字段剔除 */
export const getPortalInstanceSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.validator(idSchema)
	.handler(async ({ data, context }) =>
		getClientInstanceDetail({ instanceId: data.id, userId: context.userId }),
	);

/** 打印：渲染纯函数 HTML，前端打开新窗口调用浏览器打印 */
export const renderPortalPrintSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			instanceId: z.uuid(),
			templateId: z.uuid().optional(),
		}),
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

/** 我的待办（按本人过滤，不接受跨人查询） */
export const listPortalTodosSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			status: z.enum(["pending", "done", "dismissed"]).optional(),
			page: z.number().int().min(1).optional(),
			pageSize: z.number().int().min(1).max(100).optional(),
		}),
	)
	.handler(async ({ data, context }) => {
		const result = await listTodosForClient({
			assigneeId: context.userId,
			status: data.status,
			page: data.page,
			pageSize: data.pageSize,
		});
		// 补表单名，便于用户识别业务（定义数量有限，整表取一次即可）
		const definitions = await listPublishedFormDefinitions();
		const names = new Map(definitions.map((row) => [row.id, row.name]));
		return {
			...result,
			records: result.records.map((record) => ({
				...record,
				definitionName: record.definitionId
					? (names.get(record.definitionId) ?? "表单")
					: undefined,
			})),
		};
	});

/** 处理自己的待办：完成 / 忽略 */
export const setPortalTodoStatusSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			id: z.uuid("待办 id 不合法"),
			status: z.enum(["done", "dismissed"]),
		}),
	)
	.handler(async ({ data, context }) => {
		const record = await setTodoStatusForClient(
			data.id,
			context.userId,
			data.status,
		);
		logPortal(context, data.status === "done" ? "todo_done" : "todo_dismiss", {
			id: record.id,
			name: record.title,
		});
		return record;
	});

/** 引用源搜索（填写页的引用字段） */
export const searchPortalReferenceOptionsSFn = createServerFn({
	method: "POST",
})
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			source: z.string().min(1),
			keyword: z.string().default(""),
			page: z.number().int().min(1).default(1),
			pageSize: z.number().int().min(1).max(50).default(20),
			formCode: z.string().optional(),
		}),
	)
	.handler(async ({ data }) => {
		const adapter = APP_REFERENCE_SOURCES.find(
			(item) => item.key === data.source,
		);
		if (!adapter?.search) return [];
		return adapter.search({
			keyword: data.keyword,
			page: data.page,
			pageSize: data.pageSize,
			formCode: data.formCode,
		});
	});

/** 引用标签回显（详情与只读渲染） */
export const getPortalReferenceLabelsSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			source: z.string().min(1),
			refIds: z.array(z.string()).max(500),
			formCode: z.string().optional(),
		}),
	)
	.handler(async ({ data }) =>
		resolveReferenceLabels(data.source, data.refIds, {
			formCode: data.formCode,
		}),
	);
