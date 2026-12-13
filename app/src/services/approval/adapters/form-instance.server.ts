/**
 * form_instance 主体适配器：让表单实例接入通用审批
 *
 * 详情取自实例的 schemaSnapshot 与 data（历史不变形）；审批节点改字段走
 * reviseFormInstance（追加 source=approval 修订）；终态回写实例状态。
 */

import { toRefIdList } from "@fsdx/form-engine/schema";
import { eq } from "drizzle-orm";
import { db } from "#/db/index";
import { clientUser, formInstance } from "#/db/schema";
import { buildRefSnapshot } from "#/services/form-engine/form-data.server";
import {
	getFormInstance,
	reviseFormInstance,
	submitFormInstance,
} from "#/services/form-engine/form-instance.server";
import { resolveFieldAccessMap } from "#/services/form-engine/form-permission.server";
import { resolveReferenceLabels } from "#/services/form-engine/form-reference.server";
import { APPROVAL_SUBJECT_TYPES } from "../approval.constants";
import type {
	ApprovalSubjectAdapter,
	ApprovalSubjectSnapshot,
} from "../approval-subject.server";

/** 提取标题：标题字段值，缺省用实例 id 前 8 位 */
function instanceTitle(
	schema: { titleFieldKey?: string },
	data: Record<string, unknown>,
	id: string,
): string {
	const key = schema.titleFieldKey;
	const value = key ? data[key] : undefined;
	if (typeof value === "string" && value.trim()) return value.trim();
	return `表单记录 ${id.slice(0, 8)}`;
}

/** 取审批人的角色，用于字段级权限判定 */
async function roleIdsOf(userId: string): Promise<string[]> {
	const [row] = await db
		.select({ roleIds: clientUser.clientRoleIds })
		.from(clientUser)
		.where(eq(clientUser.id, userId))
		.limit(1);
	return row?.roleIds ?? [];
}

/** 依据字段权限过滤可写字段 */
async function filterWritable(
	definitionId: string,
	actorId: string,
	fields: readonly string[],
): Promise<string[]> {
	const access = await resolveFieldAccessMap({
		definitionId,
		roleIds: await roleIdsOf(actorId),
	});
	// 未配置字段权限视为可写（与引擎默认一致）；显式 read/hidden 才拒绝
	return fields.filter((key) => {
		const level = access[key];
		return level === undefined || level === "write";
	});
}

export const formInstanceApprovalAdapter: ApprovalSubjectAdapter = {
	type: APPROVAL_SUBJECT_TYPES.FORM_INSTANCE,
	writable: true,

	async describe(subjectId: string): Promise<ApprovalSubjectSnapshot> {
		const instance = await getFormInstance(subjectId);
		if (!instance) throw new Error("表单记录不存在或已删除");
		const schema = instance.schemaSnapshot;
		const fields = schema.fields
			.filter((field) => !field.children)
			.map((field) => ({
				key: field.key,
				label: field.label ?? field.key,
				type: field.type,
			}));
		// 引用字段在页面展示为标签而非裸 id：一次批量解析后拍平
		const snapshot = await buildRefSnapshot(
			schema,
			instance.data,
			resolveReferenceLabels,
		);
		const refLabels: Record<string, string> = {};
		for (const options of Object.values(snapshot) as Array<
			Array<{ refId: string; label: string }>
		>) {
			for (const option of options) refLabels[option.refId] = option.label;
		}
		return {
			title: instanceTitle(schema, instance.data, instance.id),
			url: `/portal/instances/${instance.id}`,
			values: instance.data,
			fields,
			refLabels,
		};
	},

	async resolveFieldRef(subjectId, fieldKey) {
		const instance = await getFormInstance(subjectId);
		if (!instance) return [];
		return toRefIdList(instance.data[fieldKey]).filter(
			(id): id is string => typeof id === "string" && id.length > 0,
		);
	},

	async resolveFieldDepts(subjectId, fieldKey) {
		const instance = await getFormInstance(subjectId);
		if (!instance) return [];
		return toRefIdList(instance.data[fieldKey]).filter(
			(id): id is string => typeof id === "string" && id.length > 0,
		);
	},

	async applyPatch(subjectId, patch, context) {
		if (!context.actorId) throw new Error("外部审批人不能修改表单字段");
		const instance = await getFormInstance(subjectId, context.executor);
		if (!instance) throw new Error("表单记录不存在或已删除");

		const writable = await filterWritable(
			instance.definitionId,
			context.actorId,
			Object.keys(patch),
		);
		const denied = Object.keys(patch).filter((key) => !writable.includes(key));
		if (denied.length > 0) {
			throw new Error(`无权修改字段：${denied.join("、")}`);
		}

		await reviseFormInstance(
			{ id: subjectId, data: { ...instance.data, ...patch } },
			{ userId: context.actorId, kind: "client" },
			{ executor: context.executor },
		);
	},

	/**
	 * 创建目标表单单据：跨表单编排的核心动作
	 *
	 * 走表单引擎正常的提交入口（校验、取号、快照、修订），因此编排出来的单据
	 * 与手工提交完全同构，也能被同一套数据权限与报表口径覆盖。
	 */
	async createSubject(input) {
		if (!input.targetKey) {
			throw new Error("目标表单未指定表单定义，无法创建单据");
		}
		if (!input.submitterId) {
			throw new Error("源单据没有站内发起人，无法创建目标单据");
		}
		const record = await submitFormInstance(
			{ definitionId: input.targetKey, data: input.values },
			{
				userId: input.submitterId,
				// 主体类型决定提交人种类：源单据是管理端代提交时目标单据也按 admin 记账，
				// 否则数据范围与审计口径会与实际不符（external 由上层拒绝，此处只会落 admin/client）
				kind: input.submitterKind === "admin" ? "admin" : "client",
			},
		);
		return {
			subjectId: record.id,
			snapshot: await this.describe(record.id),
		};
	},

	async applyRunning(subjectId, context) {
		const executor = context.executor ?? db;
		await executor
			.update(formInstance)
			.set({ status: "approving", updatedAt: new Date() })
			.where(eq(formInstance.id, subjectId));
	},

	async applyOutcome(subjectId, outcome, context) {
		const status =
			outcome === "withdrawn"
				? "returned"
				: outcome === "returned"
					? "returned"
					: outcome;
		const executor = context.executor ?? db;
		await executor
			.update(formInstance)
			.set({ status, updatedAt: new Date() })
			.where(eq(formInstance.id, subjectId));
	},
};
