/**
 * 提交后的联动：待办同步 + 自动化触发
 *
 * 集中在这里而不是塞进 submitFormInstance，是为了让「提交」这个入口保持单一职责：
 * 它只负责校验、取号、快照与落库；副作用（待办、自动化、通知）由钩子编排，
 * 将来接审批时替换的是钩子，而不是提交入口。
 */

import type { FormSchema, JsonValue } from "@fsdx/form-engine/schema";
import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	type AutomationTrigger,
	approvalBinding,
	approvalFlow,
	formInstance,
} from "#/db/schema";
import { APPROVAL_SUBJECT_TYPES } from "#/services/approval/approval.constants";
import { startApprovalInstance } from "#/services/approval/approval-instance.server";
import { notifyOps } from "#/services/notify/notify-ops.server";
import {
	clearInstanceTodos,
	syncOwnerTodos,
} from "#/services/todo/todo.server";
import { logger } from "#/shared-services/logger";
import { runAutomations } from "./form-automation.server";
import type { FormInstanceRecord } from "./form-instance.server";
import type { ActorContext } from "./form-permission.server";

/** 提交钩子入参 */
export interface SubmittedHookArgs {
	instance: FormInstanceRecord;
	definitionId: string;
	schema: FormSchema;
	trigger: Extract<AutomationTrigger, "on_create" | "on_update" | "on_import">;
	/** on_update 时被修改的字段（用于筛选监听了特定字段的自动化） */
	changedFields?: readonly string[];
	actor: ActorContext;
}

/**
 * 提交/修订后的统一钩子
 * 失败不向上抛：副作用失败不应让用户以为提交失败（提交已落库），
 * 但会以 warn 级审计留痕，便于后续排查与补偿。
 */
export async function handleInstanceSubmitted(
	args: SubmittedHookArgs,
): Promise<void> {
	const { instance } = args;

	// 审批：表单定义维度的绑定（subject_id 存表单定义 id），无绑定即普通提交
	try {
		await startApprovalInstance({
			subjectType: APPROVAL_SUBJECT_TYPES.FORM_INSTANCE,
			subjectId: instance.id,
			bindingKey: args.definitionId,
			submitterId: instance.submitterId,
			submitterKind: instance.submitterKind,
		});
	} catch (error) {
		// 审批启动失败不能静默：单据已落库，需让人能发现并人工处理
		logger.error(
			{ err: error, instanceId: instance.id, definitionId: args.definitionId },
			"审批启动失败",
		);
		notifyOps({
			eventKey: "approval.start-failed",
			title: "审批启动失败",
			content: `表单实例 ${instance.id}（${args.definitionId}）提交成功，但审批未能启动，请人工处理。`,
		});
	}

	try {
		await syncOwnerTodos({
			definitionId: args.definitionId,
			instanceId: instance.id,
			schema: args.schema,
			data: instance.data,
			title: extractTitle(args.schema, instance.data),
		});
	} catch (error) {
		// 待办同步失败不阻断自动化，但要留痕
		logger.warn({ err: error, instanceId: instance.id }, "负责人待办同步失败");
	}

	try {
		await runAutomations({
			definitionId: args.definitionId,
			schema: args.schema,
			instance,
			trigger: args.trigger,
			changedFields: args.changedFields,
			actor: args.actor,
			person: {
				userId: args.actor.userId,
				deptId: args.actor.primaryDeptId,
				leaderId: args.actor.leaderId,
			},
		});
	} catch (error) {
		// 自动化失败已在动作级别记录，这里兜住意外异常
		logger.warn({ err: error, instanceId: instance.id }, "自动化执行异常");
	}
}

/** 实例被删除时的清理 */
export async function handleInstanceDeleted(instanceId: string): Promise<void> {
	try {
		await clearInstanceTodos(instanceId);
	} catch {
		// 清理失败不阻断删除
	}
}

/** 取实例标题：标题字段值，缺省用实例 id 前 8 位 */
export function extractTitle(
	schema: FormSchema,
	data: Record<string, JsonValue>,
	instanceId?: string,
): string {
	const key = schema.titleFieldKey;
	if (key) {
		const value = data[key];
		if (typeof value === "string" && value.trim()) return value.trim();
	}
	return instanceId ? `表单记录 ${instanceId.slice(0, 8)}` : "表单记录";
}

/**
 * 补偿：提交成功但审批未启动的表单实例
 *
 * 提交与审批启动不在同一事务（提交入口保持单一职责），因此启动失败只会留痕与告警；
 * 这里定时重试，保证配置修好后不会长期停在「已提交且无审批」的状态。
 * 只扫描「有启用绑定且流程已发布」的实例，普通无审批表单不会被反复触碰。
 */
export async function retryPendingApprovalStarts(limit = 50): Promise<number> {
	const cutoff = new Date(Date.now() - 2 * 60 * 1000);
	const rows = await db
		.select({
			id: formInstance.id,
			definitionId: formInstance.definitionId,
			submitterId: formInstance.submitterId,
			submitterKind: formInstance.submitterKind,
		})
		.from(formInstance)
		.innerJoin(
			approvalBinding,
			and(
				eq(approvalBinding.subjectType, APPROVAL_SUBJECT_TYPES.FORM_INSTANCE),
				eq(approvalBinding.kind, "flow"),
				eq(approvalBinding.isEnabled, true),
				or(
					// subject_id 是多态主体的 varchar 列，definition_id 是 uuid：
					// 直接相等比较会被 Postgres 拒绝（operator does not exist: character varying = uuid）
					sql`${approvalBinding.subjectId} = ${formInstance.definitionId}::text`,
					isNull(approvalBinding.subjectId),
				),
			),
		)
		.innerJoin(approvalFlow, eq(approvalFlow.id, approvalBinding.flowId))
		.where(
			and(
				eq(formInstance.status, "submitted"),
				isNull(formInstance.deletedAt),
				lte(formInstance.submittedAt, cutoff),
				eq(approvalFlow.isPublished, true),
				isNull(approvalFlow.deletedAt),
			),
		)
		.limit(limit);

	let retried = 0;
	for (const row of rows) {
		try {
			const started = await startApprovalInstance({
				subjectType: APPROVAL_SUBJECT_TYPES.FORM_INSTANCE,
				subjectId: row.id,
				bindingKey: row.definitionId,
				submitterId: row.submitterId,
				submitterKind: row.submitterKind,
			});
			if (started) retried += 1;
		} catch (error) {
			logger.warn(
				{ err: error, instanceId: row.id },
				"审批启动补偿重试失败，下轮继续",
			);
		}
	}
	if (retried > 0) {
		logger.info({ retried }, "补偿启动了此前失败的审批");
	}
	return retried;
}
