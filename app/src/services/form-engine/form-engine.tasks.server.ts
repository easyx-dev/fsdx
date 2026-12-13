/**
 * 表单引擎的定时任务处理器
 *
 * 四类任务，全部以「批量 + 限流」方式运行，避免长时间占用事件循环：
 * - 待办到期催办：扫描到期未完成的待办并通知接收人
 * - AI 字段填充：扫描 ai_pending 标记的实例，逐个填充（失败保留标记待下轮）
 * - 报表快照：按月物化数据集聚合结果，供仪表盘快速读取
 * - 定时自动化：执行 trigger = schedule 的自动化
 */

import { and, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { formAutomation } from "#/db/schema";
import { notifyMany } from "#/services/notify/notify.server";
import {
	listReportDatasets,
	listReportWidgets,
	materializeSnapshot,
} from "#/services/report/report.server";
import { listDueTodos } from "#/services/todo/todo.server";
import { logger } from "#/shared-services/logger";
import { fillAiFields, listAiPendingInstances } from "./form-ai.server";
import { runScheduledAutomations } from "./form-automation.server";
import { getFormDefinition } from "./form-definition.server";
import { getFormInstance } from "./form-instance.server";

/** 单轮处理的待办上限（防止一次跑太久） */
const TODO_NUDGE_LIMIT = 200;
/** 单轮 AI 填充上限 */
const AI_FILL_LIMIT = 20;

/** 待办到期催办：到期未完成 → 站内信 + 推送 */
export async function nudgeDueTodos(): Promise<number> {
	const due = await listDueTodos(new Date(), TODO_NUDGE_LIMIT);
	if (due.length === 0) return 0;

	// 按接收人聚合，一个人收到一条汇总通知而不是 N 条
	const byAssignee = new Map<string, string[]>();
	for (const todo of due) {
		const list = byAssignee.get(todo.assigneeId) ?? [];
		list.push(todo.title);
		byAssignee.set(todo.assigneeId, list);
	}

	for (const [assigneeId, titles] of byAssignee) {
		await notifyMany({
			users: [{ id: assigneeId, type: "client" }],
			title: `有 ${titles.length} 条待办已到期`,
			content: titles.slice(0, 5).join("\n"),
			scene: "form-todo-due",
		}).catch((error: unknown) => {
			logger.warn({ err: error, assigneeId }, "待办催办通知发送失败");
		});
	}

	logger.info({ count: due.length }, "已发送待办到期催办");
	return due.length;
}

/** AI 字段异步填充：逐实例处理，失败保留 ai_pending 标记 */
export async function fillPendingAiFields(): Promise<number> {
	const ids = await listAiPendingInstances(AI_FILL_LIMIT);
	let filled = 0;
	for (const id of ids) {
		try {
			const instance = await getFormInstance(id);
			if (!instance) continue;
			const result = await fillAiFields({ instance });
			filled += result.filled;
		} catch (error) {
			logger.warn(
				{ err: error, instanceId: id },
				"AI 字段填充失败，保留待生成标记",
			);
		}
	}
	if (filled > 0) logger.info({ filled }, "已填充 AI 字段");
	return filled;
}

/** 报表快照物化：按月、按组件生成（聚合口径属组件，快照不能按数据集共享） */
export async function refreshReportSnapshots(): Promise<number> {
	const datasets = await listReportDatasets();
	const periodKey = new Date().toISOString().slice(0, 7);
	let count = 0;

	for (const dataset of datasets) {
		let widgets: Awaited<ReturnType<typeof listReportWidgets>>;
		try {
			widgets = await listReportWidgets(dataset.id);
		} catch (error) {
			logger.warn({ err: error, dataset: dataset.code }, "报表组件读取失败");
			continue;
		}

		for (const widget of widgets) {
			try {
				await materializeSnapshot({
					dataset,
					widget,
					periodKey,
					scopeResolver: async () => ({ kind: "all" }),
				});
				count += 1;
			} catch (error) {
				logger.warn(
					{ err: error, dataset: dataset.code, widget: widget.name },
					"报表快照物化失败",
				);
			}
		}
	}

	if (count > 0) logger.info({ count, periodKey }, "已刷新报表快照");
	return count;
}

/** 定时自动化：执行 trigger = schedule 的自动化（按表单逐个跑） */
export async function runScheduledFormAutomations(): Promise<number> {
	const rows = await db
		.select({
			definitionId: formAutomation.definitionId,
		})
		.from(formAutomation)
		.where(
			and(
				eq(formAutomation.trigger, "schedule"),
				eq(formAutomation.isEnabled, true),
				isNull(formAutomation.deletedAt),
			),
		);
	const definitionIds = [...new Set(rows.map((row) => row.definitionId))];
	let count = 0;

	for (const definitionId of definitionIds) {
		try {
			const definition = await getFormDefinition(definitionId);
			const schema = definition?.publishedVersion?.schema;
			if (!definition || !schema) continue;
			await runScheduledAutomations({
				definitionId,
				schema,
				actor: { userId: "system", roleIds: [], isRoot: true },
			});
			count += 1;
		} catch (error) {
			logger.warn({ err: error, definitionId }, "定时自动化执行失败");
		}
	}
	return count;
}
