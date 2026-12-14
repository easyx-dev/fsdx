/**
 * 外部调用可观测的 Server Function 包装层
 *
 * 五个视图（调用列表 / 链路 / 分析 / 外部系统 / Demo）共用同一份包装器：
 * 服务逻辑在 `services/external-call`，这里只做权限、入参校验与出参整形。
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import { getExternalCallAnalytics } from "#/services/external-call/external-call.analytics";
import {
	externalCallAnalyticsSchema,
	externalCallListSchema,
	externalCallRetrySchema,
	externalTargetUpsertSchema,
	externalTraceListSchema,
	externalTraceRetrySchema,
} from "#/services/external-call/external-call.schemas";
import {
	deleteExternalTarget,
	getExternalCallDetail,
	getExternalCallFilterOptions,
	getExternalCallStats,
	getExternalTraceDetail,
	getTargetSuccessRates,
	listExternalCalls,
	listExternalTargets,
	listExternalTraces,
	retryCallByAdmin,
	retryTraceByAdmin,
	saveExternalTarget,
} from "#/services/external-call/external-call.server";

/** 单条 id 入参 */
const idSchema = z.object({ id: z.string().min(1) });

/** 调用列表（分页 + 筛选 + 排序） */
export const getExternalCallListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.validator(externalCallListSchema)
	.handler(async ({ data }) => listExternalCalls(data));

/** 调用详情（含尝试时间线与不可重试原因） */
export const getExternalCallDetailSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.validator(idSchema)
	.handler(async ({ data }) => getExternalCallDetail(data.id));

/** 24h 统计卡 */
export const getExternalCallStatsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.handler(async () => getExternalCallStats());

/** 筛选下拉候选项 + 档案列表（系统下拉与「是否可重试」判断都要） */
export const getExternalCallFilterOptionsSFn = createServerFn({
	method: "GET",
})
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.handler(async () => {
		const [options, targets] = await Promise.all([
			getExternalCallFilterOptions(),
			listExternalTargets(),
		]);
		return {
			...options,
			targets: targets.map((row) => ({ code: row.code, name: row.name })),
		};
	});

/** 手动重试单条调用 */
export const retryExternalCallSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_RETRY)])
	.validator(externalCallRetrySchema)
	.handler(async ({ data, context }) =>
		retryCallByAdmin(data.id, {
			force: data.force,
			operator: { id: context.user.id, username: context.user.username },
		}),
	);

/** 链路列表 */
export const getExternalTraceListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.validator(externalTraceListSchema)
	.handler(async ({ data }) => listExternalTraces(data));

/** 链路详情（瀑布图数据） */
export const getExternalTraceDetailSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.validator(z.object({ traceId: z.string().min(1) }))
	.handler(async ({ data }) => getExternalTraceDetail(data.traceId));

/** 链路级重试：重试该链所有失败步骤 */
export const retryExternalTraceSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_RETRY)])
	.validator(externalTraceRetrySchema)
	.handler(async ({ data, context }) =>
		retryTraceByAdmin(data.traceId, {
			id: context.user.id,
			username: context.user.username,
		}),
	);

/** 外部系统档案列表（含 24h 成功率） */
export const getExternalTargetListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.handler(async () => {
		const [records, rates] = await Promise.all([
			listExternalTargets(),
			getTargetSuccessRates(),
		]);
		return {
			records: records.map((row) => ({
				...row,
				successRate: rates.get(row.code) ?? null,
			})),
		};
	});

/** 保存档案（新建 / 编辑） */
export const saveExternalTargetSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_CONFIG)])
	.validator(externalTargetUpsertSchema)
	.handler(async ({ data, context }) =>
		saveExternalTarget(data, {
			id: context.user.id,
			username: context.user.username,
		}),
	);

/** 删除档案（软删，预置不可删） */
export const deleteExternalTargetSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_CONFIG)])
	.validator(idSchema)
	.handler(async ({ data, context }) => {
		await deleteExternalTarget(data.id, {
			id: context.user.id,
			username: context.user.username,
		});
		return { ok: true };
	});

/** 分析数据 */
export const getExternalCallAnalyticsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.EXTERNAL_CALL_VIEW)])
	.validator(externalCallAnalyticsSchema)
	.handler(async ({ data }) => getExternalCallAnalytics(data));
