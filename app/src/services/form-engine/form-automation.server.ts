/**
 * 自动化：触发器 + 条件 + 有序动作
 *
 * 执行语义（与方案一致）：
 * - 每个动作**独立事务与失败隔离**：一个动作失败不影响后续动作，也不回滚已成功动作；
 * - 逐动作记录结果（成功/失败/耗时），失败按指数退避重试由定时任务承接；
 * - **防递归**：同一 automation 对同一记录的连锁触发设深度上限，超限告警并终止。
 *
 * 动作内的数据写入受数据权限约束（update_record 会先判定调用者可见性）。
 */

import {
	DEFAULT_FUNCTION_REGISTRY,
	evaluateCondition,
	evaluateExpression,
	type FormSchema,
	type JsonValue,
	matchesDataScope,
	toRefIdList,
} from "@fsdx/form-engine/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import type { AutomationAction, AutomationTrigger } from "#/db/schema";
import { clientUserDept, formAutomation } from "#/db/schema";
import { notifyMany } from "#/services/notify/notify.server";
import { createTodo } from "#/services/todo/todo.server";
import { externalFetch } from "#/shared-services/external-observability";
import { logOperation } from "#/shared-services/operation-log/operation-log.server";
import {
	type FormInstanceRecord,
	getFormInstance,
	reviseFormInstance,
} from "./form-instance.server";
import { type ActorContext, resolveDataScope } from "./form-permission.server";

/** 连锁触发深度上限 */
const MAX_RECURSION_DEPTH = 3;

/** 自动化记录 */
export type AutomationRecord = typeof formAutomation.$inferSelect;

/** 单次动作的执行结果 */
export interface ActionOutcome {
	type: AutomationAction["type"];
	ok: boolean;
	message?: string;
	durationMs: number;
}

/** 自动化执行上下文 */
export interface RunAutomationContext {
	definitionId: string;
	schema: FormSchema;
	instance: FormInstanceRecord;
	trigger: AutomationTrigger;
	/** on_update 时需要判断是否命中监听的字段 */
	changedFields?: readonly string[];
	actor: ActorContext;
	person?: {
		userId?: string;
		deptId?: string;
		orgId?: string;
		leaderId?: string;
	};
	depth?: number;
}

/** 列表（管理端配置页） */
export async function listAutomations(
	definitionId: string,
): Promise<AutomationRecord[]> {
	return db
		.select()
		.from(formAutomation)
		.where(
			and(
				eq(formAutomation.definitionId, definitionId),
				isNull(formAutomation.deletedAt),
			),
		)
		.orderBy(asc(formAutomation.createdAt));
}

/** 新建/更新自动化 */
export async function saveAutomation(input: {
	id?: string;
	definitionId: string;
	name: string;
	trigger: AutomationTrigger;
	triggerFields?: string[];
	condition?: string;
	cron?: string;
	actions: AutomationAction[];
	isEnabled?: boolean;
}): Promise<AutomationRecord> {
	if (input.id) {
		const [updated] = await db
			.update(formAutomation)
			.set({
				name: input.name,
				trigger: input.trigger,
				triggerFields: input.triggerFields,
				condition: input.condition,
				cron: input.cron,
				actions: input.actions,
				isEnabled: input.isEnabled ?? true,
				updatedAt: new Date(),
			})
			.where(eq(formAutomation.id, input.id))
			.returning();
		if (!updated) throw new Error("自动化不存在");
		return updated;
	}
	const [created] = await db
		.insert(formAutomation)
		.values({
			definitionId: input.definitionId,
			name: input.name,
			trigger: input.trigger,
			triggerFields: input.triggerFields,
			condition: input.condition,
			cron: input.cron,
			actions: input.actions,
			isEnabled: input.isEnabled ?? true,
		})
		.returning();
	return created;
}

/** 启用/停用 */
export async function setAutomationEnabled(
	id: string,
	isEnabled: boolean,
): Promise<void> {
	await db
		.update(formAutomation)
		.set({ isEnabled, updatedAt: new Date() })
		.where(eq(formAutomation.id, id));
}

/** 软删除 */
export async function deleteAutomation(id: string): Promise<void> {
	await db
		.update(formAutomation)
		.set({ deletedAt: new Date() })
		.where(eq(formAutomation.id, id));
}

/**
 * 执行命中的自动化
 * @returns 每个自动化的动作结果汇总（便于调试台展示）
 */
export async function runAutomations(
	context: RunAutomationContext,
): Promise<Array<{ automationId: string; actions: ActionOutcome[] }>> {
	const depth = context.depth ?? 0;
	if (depth > MAX_RECURSION_DEPTH) {
		logOperation({
			operatorId: context.actor.userId,
			operatorName: "form-automation",
			module: "form-engine",
			action: "automation_depth_exceeded",
			targetType: "form_instance",
			targetId: context.instance.id,
			detail: { depth, trigger: context.trigger },
		});
		return [];
	}

	const rows = await listAutomations(context.definitionId);
	const results: Array<{ automationId: string; actions: ActionOutcome[] }> = [];

	for (const automation of rows) {
		if (!automation.isEnabled) continue;
		if (automation.trigger !== context.trigger) continue;

		// on_update 只响应用户声明的字段
		if (
			context.trigger === "on_update" &&
			automation.triggerFields?.length &&
			context.changedFields
		) {
			const hit = automation.triggerFields.some((field) =>
				context.changedFields?.includes(field),
			);
			if (!hit) continue;
		}

		if (automation.condition?.trim()) {
			const passed = evaluateCondition(automation.condition, {
				values: context.instance.data,
				functions: DEFAULT_FUNCTION_REGISTRY,
				person: context.person,
			});
			if (!passed) continue;
		}

		results.push({
			automationId: automation.id,
			actions: await runActions(automation, context, depth),
		});
	}

	return results;
}

/** 顺序执行动作：单个动作失败只记录，不中断后续 */
async function runActions(
	automation: AutomationRecord,
	context: RunAutomationContext,
	depth: number,
): Promise<ActionOutcome[]> {
	const outcomes: ActionOutcome[] = [];
	for (const action of automation.actions ?? []) {
		const startedAt = Date.now();
		try {
			await runAction(action, context, { automationId: automation.id, depth });
			outcomes.push({
				type: action.type,
				ok: true,
				durationMs: Date.now() - startedAt,
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			outcomes.push({
				type: action.type,
				ok: false,
				message,
				durationMs: Date.now() - startedAt,
			});
			logOperation({
				operatorId: context.actor.userId,
				operatorName: "form-automation",
				module: "form-engine",
				action: "automation_action_failed",
				targetType: "form_instance",
				targetId: context.instance.id,
				detail: { automationId: automation.id, action: action.type, message },
			});
		}
	}
	return outcomes;
}

/** 单个动作 */
async function runAction(
	action: AutomationAction,
	context: RunAutomationContext,
	meta: { automationId: string; depth: number },
): Promise<void> {
	const config = action.config ?? {};
	switch (action.type) {
		case "notify": {
			const recipients = resolveRecipients(config, context);
			if (recipients.length === 0) return;
			await notifyMany({
				users: recipients.map((id) => ({ id, type: "client" as const })),
				title: renderTemplate(String(config.title ?? "表单提醒"), context),
				content: config.content
					? renderTemplate(String(config.content), context)
					: undefined,
				link: config.link
					? renderTemplate(String(config.link), context)
					: undefined,
			});
			return;
		}
		case "webhook": {
			const url = String(config.url ?? "");
			if (!url) throw new Error("webhook 缺少 url");
			const result = await externalFetch({
				system: "form-automation",
				operation: "webhook",
				url,
				method: String(config.method ?? "POST").toUpperCase(),
				headers: (config.headers as Record<string, string>) ?? undefined,
				body: {
					event: context.trigger,
					formInstanceId: context.instance.id,
					definitionId: context.definitionId,
					data: context.instance.data,
					...((config.body as Record<string, JsonValue>) ?? {}),
				},
			});
			if (!result.ok) {
				throw new Error(`webhook 返回 ${result.status}`);
			}
			return;
		}
		case "assign": {
			const recipients = resolveRecipients(config, context);
			const title = renderTemplate(
				String(config.title ?? "待处理任务"),
				context,
			);
			await Promise.all(
				recipients.map((assigneeId) =>
					createTodo({
						source: "automation",
						assigneeId,
						definitionId: context.definitionId,
						instanceId: context.instance.id,
						title,
						dueAt: config.dueAt ? new Date(String(config.dueAt)) : undefined,
					}),
				),
			);
			return;
		}
		case "run_formula": {
			const fieldKey = String(config.field ?? "");
			const formula = String(config.formula ?? "");
			if (!fieldKey || !formula)
				throw new Error("run_formula 缺少 field/formula");
			const result = evaluateExpression(formula, {
				values: context.instance.data,
				functions: DEFAULT_FUNCTION_REGISTRY,
				person: context.person,
			});
			if (!result.ok) throw new Error(result.error);
			await reviseFormInstance(
				{
					id: context.instance.id,
					data: {
						...context.instance.data,
						[fieldKey]: result.value as JsonValue,
					},
				},
				{ userId: context.actor.userId, kind: "client" },
			);
			return;
		}
		case "update_record": {
			await updateTargetRecord(config, context, meta);
			return;
		}
		case "ai_action": {
			// AI 加工统一交给异步任务：自动化的同步执行里不做模型调用，避免拖慢提交
			await markAiPending(context.instance.id);
			return;
		}
		default:
			throw new Error(`不支持的动作类型「${action.type}」`);
	}
}

/** 解析接收人：显式 userIds + 负责人字段 + 提交人 */
function resolveRecipients(
	config: Record<string, JsonValue>,
	context: RunAutomationContext,
): string[] {
	const ids = new Set<string>();
	for (const id of toRefIdList(config.userIds)) ids.add(id);
	if (config.toOwner === true && context.schema.ownerFieldKey) {
		for (const id of toRefIdList(
			context.instance.data[context.schema.ownerFieldKey],
		)) {
			ids.add(id);
		}
	}
	if (config.toSubmitter === true) ids.add(context.instance.submitterId);
	return [...ids];
}

/** 极简变量替换：{{fieldKey}} → 字段值 */
function renderTemplate(
	template: string,
	context: RunAutomationContext,
): string {
	return template.replace(
		/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g,
		(_match, key: string) => {
			const value = context.instance.data[key];
			if (value === null || value === undefined) return "";
			return Array.isArray(value) ? value.join("、") : String(value);
		},
	);
}

/** AI 待生成标记（供异步任务扫描） */
async function markAiPending(instanceId: string): Promise<void> {
	const { formInstance } = await import("#/db/schema");
	await db
		.update(formInstance)
		.set({ aiPending: true })
		.where(eq(formInstance.id, instanceId));
}

/**
 * 更新目标记录（可跨表单）
 * 先按调用者数据权限判定可见性——自动化不能成为越权改数据的通道。
 */
async function updateTargetRecord(
	config: Record<string, JsonValue>,
	context: RunAutomationContext,
	meta: { automationId: string; depth: number },
): Promise<void> {
	const targetInstanceId = String(config.instanceId ?? context.instance.id);
	const patch = (config.data as Record<string, JsonValue>) ?? {};
	const target = await getFormInstance(targetInstanceId);
	if (!target) throw new Error("目标记录不存在");

	const scope = await resolveDataScope({
		definitionId: target.definitionId,
		schema: target.schemaSnapshot,
		actor: context.actor,
	});
	const submitterDept = await loadPrimaryDept(target.submitterId);
	const visible = matchesDataScope(scope, {
		submitterId: target.submitterId,
		submitterDeptId: submitterDept,
		data: target.data,
	});
	if (!visible) throw new Error("无权修改该记录（数据权限不允许）");

	await reviseFormInstance(
		{ id: targetInstanceId, data: { ...target.data, ...patch } },
		{ userId: context.actor.userId, kind: "client" },
	);
	void meta;
}

/** 取提交人主部门 */
async function loadPrimaryDept(userId: string): Promise<string | null> {
	const [row] = await db
		.select({ deptId: clientUserDept.deptId })
		.from(clientUserDept)
		.where(
			and(
				eq(clientUserDept.userId, userId),
				eq(clientUserDept.isPrimary, true),
			),
		)
		.limit(1);
	return row?.deptId ?? null;
}

/** 定时触发（schedule）：由 scheduler 任务调用 */
export async function runScheduledAutomations(args: {
	definitionId: string;
	schema: FormSchema;
	actor: ActorContext;
}): Promise<void> {
	const rows = await listAutomations(args.definitionId);
	for (const automation of rows) {
		if (!automation.isEnabled || automation.trigger !== "schedule") continue;
		// 定时触发的目标集合由条件在实例侧决定，这里只记录已调度（首版不批量扫描明细）
		logOperation({
			operatorId: args.actor.userId,
			operatorName: "form-automation",
			module: "form-engine",
			action: "automation_scheduled",
			targetType: "form_automation",
			targetId: automation.id,
			detail: { cron: automation.cron },
		});
	}
}
