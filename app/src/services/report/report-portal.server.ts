/**
 * 员工门户报表服务：仪表盘运行与数据集只读查询
 *
 * 报表是跨表聚合，最容易绕过单表单检查，因此**每个数据集/关联表单都叠加当前用户的数据范围**：
 * 由 `resolveClientFormActor` 取角色与部门，`resolveDataScope` 产出条件后交给报表引擎，
 * 数据集里引用到的每张表单各解析一次（同一请求内缓存，避免同名表单重复计算）。
 */

import type { DataScopeCondition, JsonValue } from "@fsdx/form-engine/schema";
import { getFormDefinitionByCode } from "../form-engine/form-definition.server";
import { resolveDataScope } from "../form-engine/form-permission.server";
import { resolveClientFormActor } from "../form-engine/form-portal.server";
import {
	type DatasetScopeResolver,
	getReportDashboardByCode,
	getReportDatasetByCode,
	listReportDashboards,
	listReportDatasets,
	runDashboard,
	runDatasetRows,
} from "./report.server";

/** 门户可选报表（只读：仪表盘运行 + 数据集预览） */
export async function listPortalReports() {
	const [dashboards, datasets] = await Promise.all([
		listReportDashboards(),
		listReportDatasets(),
	]);
	return {
		dashboards: dashboards.map((row) => ({
			code: row.code,
			name: row.name,
		})),
		datasets: datasets.map((row) => ({
			code: row.code,
			name: row.name,
			description: row.description,
		})),
	};
}

/** 按当前用户构造数据范围解析器（同一表单编码只算一次） */
async function buildScopeResolver(
	userId: string,
): Promise<DatasetScopeResolver> {
	const actor = await resolveClientFormActor(userId);
	const cache = new Map<string, DataScopeCondition>();

	return async (formCode: string) => {
		const cached = cache.get(formCode);
		if (cached) return cached;
		const definition = await getFormDefinitionByCode(formCode);
		// 定义不存在时按 fail-closed 处理，绝不放行全量
		const condition: DataScopeCondition = definition
			? await resolveDataScope({
					definitionId: definition.id,
					schema: definition.schema,
					actor,
				})
			: { kind: "anyOf", clauses: [] };
		cache.set(formCode, condition);
		return condition;
	};
}

/**
 * 运行仪表盘：**统一实时查询**
 *
 * `report_snapshot` 是运维侧按全量口径物化的全局聚合，无法叠加客户端数据范围，
 * 门户若读快照会绕过行级权限；因此员工侧一律实时查询（数据范围对主表与每个 join 生效）。
 */
export async function runPortalDashboard(args: {
	code: string;
	userId: string;
}) {
	const dashboard = await getReportDashboardByCode(args.code);
	if (!dashboard) throw new Error("仪表盘不存在或已删除");
	return runDashboard({
		dashboard,
		scopeResolver: await buildScopeResolver(args.userId),
		preferSnapshot: false,
	});
}

/** 数据集只读预览：返回扁平行，范围条件对主表与每个 join 同时生效 */
export async function previewPortalDataset(args: {
	code: string;
	userId: string;
	limit?: number;
}): Promise<Array<Record<string, JsonValue>>> {
	const dataset = await getReportDatasetByCode(args.code);
	if (!dataset) throw new Error("数据集不存在或已删除");
	return runDatasetRows({
		dataset,
		scopeResolver: await buildScopeResolver(args.userId),
		limit: args.limit ?? 50,
	});
}
