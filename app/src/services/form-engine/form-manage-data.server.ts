/**
 * 表单数据管理（管理视角）服务层：列表 / 导出 / 统计 / 代填
 *
 * 与「我的数据」的差异只有可见范围：这里由客户端角色的数据范围决定（不是仅本人），
 * 字段权限在每条读写链路上同样叠加。SFn 只做鉴权与入参校验，能力入口全部在这里，
 * 以便将来开放 API 复用同一套编排。
 */

import type { FormQuery, JsonValue } from "@fsdx/form-engine/schema";
import {
	type FormDefinitionRecord,
	getFormDefinition,
} from "./form-definition.server";
import { resolveDerivedValues } from "./form-derived.server";
import { handleInstanceSubmitted } from "./form-hooks.server";
import {
	blankInstanceData,
	type FormInstanceRecord,
	getFormInstance,
	reviseFormInstance,
	saveFormInstanceDraft,
	submitFormInstance,
} from "./form-instance.server";
import {
	resolveDataScope,
	resolveFieldAccessMap,
} from "./form-permission.server";
import { resolveClientFormActor } from "./form-portal.server";
import {
	aggregateFormInstances,
	listFormInstances,
	listFormInstancesForExport,
} from "./form-query.server";
import { listFormDataViews } from "./form-view.server";

/** 管理视角的上下文：定义 + 角色（后续据此算字段权限与数据范围） */
async function loadManageContext(args: {
	definitionId: string;
	userId: string;
}): Promise<{
	definition: FormDefinitionRecord;
	actor: Awaited<ReturnType<typeof resolveClientFormActor>>;
}> {
	const definition = await getFormDefinition(args.definitionId);
	if (!definition) throw new Error("表单不存在或已删除");
	const actor = await resolveClientFormActor(args.userId);
	return { definition, actor };
}

/** 数据页初始化：定义 + 空白数据 + 命名视图 + 字段权限 */
export async function getManageDataInit(args: {
	definitionId: string;
	userId: string;
}) {
	const { definition, actor } = await loadManageContext(args);
	const [fieldAccess, views] = await Promise.all([
		resolveFieldAccessMap({
			definitionId: definition.id,
			roleIds: actor.roleIds,
		}),
		listFormDataViews(definition.id),
	]);
	return {
		definition,
		blankData: blankInstanceData(definition),
		fieldAccess,
		views,
	};
}

/** 管理视角列表：叠加当前用户的数据范围，派生字段现算 */
export async function listManageInstances(args: {
	definitionId: string;
	query?: FormQuery;
	userId: string;
}) {
	const { definition, actor } = await loadManageContext(args);
	const dataScope = await resolveDataScope({
		definitionId: definition.id,
		schema: definition.schema,
		actor,
	});
	const result = await listFormInstances({
		definitionId: definition.id,
		query: args.query,
		dataScope,
	});
	const derived = await resolveDerivedValues(
		definition.schema,
		result.records.map((record) => record.data),
	);
	return {
		...result,
		records: result.records.map((record, index) => ({
			...record,
			data: {
				...record.data,
				...(derived[index] as Record<string, JsonValue>),
			},
		})),
	};
}

/** 导出（上限由查询层控制），同样叠加数据范围与字段权限 */
export async function exportManageInstances(args: {
	definitionId: string;
	query?: FormQuery;
	userId: string;
}) {
	const { definition, actor } = await loadManageContext(args);
	const [dataScope, fieldAccess] = await Promise.all([
		resolveDataScope({
			definitionId: definition.id,
			schema: definition.schema,
			actor,
		}),
		resolveFieldAccessMap({
			definitionId: definition.id,
			roleIds: actor.roleIds,
		}),
	]);
	const records = await listFormInstancesForExport({
		definitionId: definition.id,
		query: args.query,
		dataScope,
	});
	return {
		records,
		hiddenFields: Object.entries(fieldAccess)
			.filter(([, level]) => level === "hidden")
			.map(([key]) => key),
	};
}

/** 统计（维度分组 + 指标聚合），叠加数据范围 */
export async function runManageAnalytics(args: {
	definitionId: string;
	query: FormQuery;
	userId: string;
}) {
	const { definition, actor } = await loadManageContext(args);
	const dataScope = await resolveDataScope({
		definitionId: definition.id,
		schema: definition.schema,
		actor,
	});
	return aggregateFormInstances({
		definitionId: definition.id,
		query: args.query,
		dataScope,
	});
}

/**
 * 代填 / 修改实例（管理视角，仍以当前用户作为提交人）
 *
 * draft 只写草稿、不触发自动化与待办；submitted 走唯一提交入口并同步钩子。
 */
export async function submitManageInstance(args: {
	definitionId: string;
	id?: string;
	data: Record<string, JsonValue>;
	status: "draft" | "submitted";
	userId: string;
}): Promise<FormInstanceRecord> {
	const { definition, actor } = await loadManageContext(args);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: definition.id,
		roleIds: actor.roleIds,
	});

	if (args.status === "draft") {
		return saveFormInstanceDraft(
			{ definitionId: definition.id, id: args.id, data: args.data },
			{ userId: args.userId, kind: "client" },
		);
	}

	// 已提交/审批中的记录只能修订，不能再走提交入口（会重置状态并重复发起审批）
	if (args.id) {
		const existing = await getFormInstance(args.id);
		if (existing && existing.status !== "draft") {
			return reviseFormInstance(
				{ id: args.id, data: args.data },
				{ userId: args.userId, kind: "client" },
				{
					fieldAccess,
					person: {
						userId: args.userId,
						deptId: actor.primaryDeptId,
						leaderId: actor.leaderId,
					},
				},
			);
		}
	}

	const record = await submitFormInstance(
		{ definitionId: definition.id, id: args.id, data: args.data },
		{ userId: args.userId, kind: "client" },
		{
			fieldAccess,
			person: {
				userId: args.userId,
				deptId: actor.primaryDeptId,
				leaderId: actor.leaderId,
			},
		},
	);
	await handleInstanceSubmitted({
		instance: record,
		definitionId: definition.id,
		schema: record.schemaSnapshot,
		trigger: args.id ? "on_update" : "on_create",
		changedFields: Object.keys(args.data),
		actor,
	});
	// 审批启动会把实例改成 approving，返回最新状态
	return (await getFormInstance(record.id)) ?? record;
}
