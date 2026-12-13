/**
 * 员工门户报表 Server Functions：只读（列仪表盘 / 运行仪表盘 / 数据集预览）
 *
 * 与管理端报表的差异：不提供数据集、组件、仪表盘的增删改（配置属于运维能力）；
 * 数据范围在服务层按客户端角色计算，前端只消费结果。
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { clientAuthGuard } from "#/middleware/client-auth";
import {
	listPortalReports,
	previewPortalDataset,
	runPortalDashboard,
} from "#/services/report/report-portal.server";

/** 门户可用的报表清单（仪表盘 + 数据集） */
export const listPortalReportsSFn = createServerFn({ method: "GET" })
	.middleware([clientAuthGuard])
	.handler(async () => listPortalReports());

/** 运行仪表盘（快照 / 实时） */
export const runPortalDashboardSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			code: z.string().min(1),
		}),
	)
	.handler(async ({ data, context }) =>
		runPortalDashboard({ ...data, userId: context.userId }),
	);

/** 数据集只读预览 */
export const previewPortalDatasetSFn = createServerFn({ method: "POST" })
	.middleware([clientAuthGuard])
	.validator(
		z.object({
			code: z.string().min(1),
			limit: z.number().int().min(1).max(200).optional(),
		}),
	)
	.handler(async ({ data, context }) =>
		previewPortalDataset({ ...data, userId: context.userId }),
	);
