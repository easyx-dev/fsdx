/**
 * 审批定时维护：超时自动决议、到期催办、终态回写补偿
 *
 * 自动决议以系统身份写入记录并推进；催办按 nudgedAt 幂等，避免每小时重复轰炸；
 * 补偿任务重试「引擎已终态、业务未回写」的实例。
 */

import {
	type CalendarMode,
	ESCALATION_ACTION_LABELS,
	type FlowEscalationLevel,
	flowNodeById,
} from "@fsdx/approval/schema";
import { addWorkHours, type WorkCalendar } from "@fsdx/lib/workday";
import { and, eq, inArray, isNotNull, isNull, lt, lte, or } from "drizzle-orm";
import { db, withTransaction } from "#/db/index";
import { approvalInstance, approvalTask, approvalToken } from "#/db/schema";
import { notifyOps } from "#/services/notify/notify-ops.server";
import { completeApprovalTodos } from "#/services/todo/todo.server";
import { logger } from "#/shared-services/logger";
import { logOperation } from "#/shared-services/operation-log/operation-log.server";
import { APPROVAL_TODO_PATH, approvalInstanceLink } from "./approval.constants";
import { resolveApprovers } from "./approval-approver.server";
import { getApprovalWorkCalendar } from "./approval-calendar.server";
import { retryFailedChainRuns } from "./approval-chain.server";
import {
	activateDelayNode,
	buildEngineSession,
	createApproveTasks,
	finalizeNode,
	insertRecord,
	queueNotification,
} from "./approval-engine.server";
import {
	parseFlowSnapshot,
	syncApprovalOutcomeForInstance,
	syncFailedApprovalOutcomes,
} from "./approval-instance.server";
import {
	flushApprovalOutbox,
	notifyApprovalNudge,
} from "./approval-notify.server";
import { listDueDelayTokens } from "./approval-token.server";

/** 本轮选中的升级级别 */
interface EscalationPick {
	index: number;
	afterHours: number;
	action: FlowEscalationLevel["action"];
	comment?: string;
	target?: FlowEscalationLevel["target"];
}

/**
 * 批量取实例并建索引
 *
 * 三个扫描任务都是「先取任务行、再逐行看实例」的形态，逐行查库是典型 N+1；
 * 统一走一次 inArray 查询。
 */
async function loadInstanceMap(
	instanceIds: readonly string[],
): Promise<Map<string, typeof approvalInstance.$inferSelect>> {
	if (instanceIds.length === 0) return new Map();
	const rows = await db
		.select()
		.from(approvalInstance)
		.where(inArray(approvalInstance.id, [...new Set(instanceIds)]));
	return new Map(rows.map((row) => [row.id, row]));
}

/** 催办间隔：同一任务 6 小时内不重复提醒 */
const NUDGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** 超时自动决议：按任务上冻结的策略生效（先到先得，抢不到即跳过） */
export async function autoDecideOverdueTasks(limit = 100): Promise<number> {
	const now = new Date();
	const rows = await db
		.select()
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.status, "pending"),
				inArray(approvalTask.autoDecide, ["approve", "reject"]),
				isNotNull(approvalTask.dueAt),
				lte(approvalTask.dueAt, now),
			),
		)
		.limit(limit);

	const instanceMap = await loadInstanceMap(rows.map((row) => row.instanceId));
	let decided = 0;
	for (const row of rows) {
		const instance = instanceMap.get(row.instanceId);
		if (instance?.status !== "running") continue;

		const flow = parseFlowSnapshot(instance.flowSnapshot);
		const node = flowNodeById(flow, row.nodeId);
		if (node?.kind !== "approve") continue;

		const decision = row.autoDecide === "approve" ? "approve" : "reject";
		const outbox = await withTransaction(async (tx) => {
			// 与人工处理共用实例行锁，保证会签/或签并发下结论唯一
			const [locked] = await tx
				.select()
				.from(approvalInstance)
				.where(eq(approvalInstance.id, row.instanceId))
				.for("update");
			if (locked?.status !== "running") return null;
			if (locked.round !== row.round) return null;
			const [claimed] = await tx
				.update(approvalTask)
				.set({
					status: "done",
					decision,
					completedAt: now,
					updatedAt: now,
				})
				.where(
					and(eq(approvalTask.id, row.id), eq(approvalTask.status, "pending")),
				)
				.returning();
			if (!claimed) return null;
			await completeApprovalTodos([claimed.id], tx);

			const session = buildEngineSession({
				tx,
				instance: locked,
				flow,
				actorKind: "system",
				actorId: null,
				actorName: "系统",
			});
			await insertRecord(session, {
				action: decision === "approve" ? "auto_approve" : "auto_reject",
				nodeId: row.nodeId,
				taskId: row.id,
				comment: "超过节点时限，按配置自动处理",
			});
			await finalizeNode(session, node, row.entrySeq);
			return session.outbox;
		});
		if (!outbox) continue;
		decided += 1;
		await flushApprovalOutbox(outbox);
		await syncApprovalOutcomeForInstance(instance.id);
	}

	if (decided > 0) {
		logOperation({
			operatorId: null,
			operatorName: "系统",
			operatorType: "system",
			module: "approval",
			action: "auto_decide",
			targetType: "approval_instance",
			detail: { decided },
		});
	}
	return decided;
}

/**
 * 延时节点到点激活：消费等待中的令牌并继续流转
 *
 * 与超时决议共用实例行锁；令牌用条件更新抢占，重复扫描不会重复推进。
 */
export async function activateDueDelays(limit = 100): Promise<number> {
	const due = await listDueDelayTokens(db, limit);
	const instanceMap = await loadInstanceMap(
		due.map((token) => token.instanceId),
	);
	let activated = 0;
	for (const token of due) {
		const instance = instanceMap.get(token.instanceId);
		if (instance?.status !== "running") continue;
		const flow = parseFlowSnapshot(instance.flowSnapshot);
		const node = flowNodeById(flow, token.nodeId);
		if (node?.kind !== "delay") continue;

		const outbox = await withTransaction(async (tx) => {
			const [locked] = await tx
				.select()
				.from(approvalInstance)
				.where(eq(approvalInstance.id, token.instanceId))
				.for("update");
			if (locked?.status !== "running") return null;
			if (locked.round !== token.round) return null;
			// 抢占令牌：只有仍处于等待且已到点的那条才会被更新
			const [claimed] = await tx
				.update(approvalToken)
				.set({ state: "consumed", updatedAt: new Date() })
				.where(
					and(
						eq(approvalToken.id, token.id),
						eq(approvalToken.state, "waiting"),
						lte(approvalToken.dueAt, new Date()),
					),
				)
				.returning();
			if (!claimed) return null;
			const session = buildEngineSession({
				tx,
				instance: locked,
				flow,
				actorKind: "system",
				actorId: null,
				actorName: "系统",
			});
			await activateDelayNode(
				session,
				node,
				token.entrySeq,
				[],
				token.splitGroupId,
			);
			return session.outbox;
		});
		if (!outbox) continue;
		activated += 1;
		await flushApprovalOutbox(outbox);
		await syncApprovalOutcomeForInstance(instance.id);
	}
	return activated;
}

/**
 * 超时升级：按节点配置的升级链逐级执行
 *
 * 每一级只执行一次（任务上的 escalationLevel 记录已执行到第几级），动作分四类：
 * 提醒上级 / 转交上级 / 加签上级 / 自动决议。配了升级链的节点不再走 timeoutAction，
 * 避免两套超时机制同时改同一批任务。
 */
export async function escalateOverdueTasks(limit = 100): Promise<number> {
	const now = new Date();
	const rows = await db
		.select({
			id: approvalTask.id,
			instanceId: approvalTask.instanceId,
			nodeId: approvalTask.nodeId,
			round: approvalTask.round,
			entrySeq: approvalTask.entrySeq,
			createdAt: approvalTask.createdAt,
			escalationLevel: approvalTask.escalationLevel,
		})
		.from(approvalTask)
		.innerJoin(
			approvalInstance,
			eq(approvalInstance.id, approvalTask.instanceId),
		)
		.where(
			and(
				eq(approvalInstance.status, "running"),
				eq(approvalTask.status, "pending"),
				eq(approvalTask.kind, "approve"),
				isNotNull(approvalTask.dueAt),
				lte(approvalTask.dueAt, now),
			),
		)
		.limit(limit);
	if (rows.length === 0) return 0;

	const workCalendar = await getApprovalWorkCalendar();
	const instanceMap = await loadInstanceMap(rows.map((row) => row.instanceId));
	let escalated = 0;
	for (const row of rows) {
		const instance = instanceMap.get(row.instanceId);
		if (instance?.status !== "running") continue;
		const flow = parseFlowSnapshot(instance.flowSnapshot);
		const node = flowNodeById(flow, row.nodeId);
		if (node?.kind !== "approve") continue;
		const levels = node.escalation ?? [];
		if (levels.length === 0) continue;

		const next = pickEscalationLevel(
			levels,
			row.createdAt,
			now,
			node.calendar,
			workCalendar,
			row.escalationLevel,
		);
		if (!next) continue;

		let skipReason: string | null = null;
		const outbox = await withTransaction(async (tx) => {
			const [locked] = await tx
				.select()
				.from(approvalInstance)
				.where(eq(approvalInstance.id, row.instanceId))
				.for("update");
			if (locked?.status !== "running") return null;
			if (locked.round !== row.round) return null;

			// 接收人先解析：解析不到人时绝不能动任务状态
			// （transfer 会把原任务以「无结论」结束，那样节点就再也没有 pending 任务可推进）
			const resolved = await resolveApprovers(next.target ?? [], {
				subjectType: locked.subjectType,
				subjectId: locked.subjectId,
				submitterId: locked.submitterId,
				submitterKind: locked.submitterKind,
				values: locked.currentSnapshot,
				externalApprovers: locked.externalApprovers ?? undefined,
			});
			const needsTarget =
				next.action !== "auto_approve" && next.action !== "auto_reject";
			if (
				needsTarget &&
				resolved.userIds.length === 0 &&
				resolved.externalIds.length === 0
			) {
				skipReason = `升级动作「${ESCALATION_ACTION_LABELS[next.action]}」未解析到接收人，已跳过本级`;
				return null;
			}

			// 抢占本级：同一级只会被执行一次
			const [claimed] = await tx
				.update(approvalTask)
				.set({ escalationLevel: next.index + 1, updatedAt: now })
				.where(
					and(
						eq(approvalTask.id, row.id),
						eq(approvalTask.status, "pending"),
						eq(approvalTask.escalationLevel, row.escalationLevel),
					),
				)
				.returning();
			if (!claimed) return null;

			const session = buildEngineSession({
				tx,
				instance: locked,
				flow,
				actorKind: "system",
				actorId: null,
				actorName: "系统",
			});
			await insertRecord(session, {
				action: "escalate",
				nodeId: row.nodeId,
				entrySeq: row.entrySeq,
				taskId: row.id,
				comment:
					next.comment ??
					`超时 ${next.afterHours} 小时，执行「${ESCALATION_ACTION_LABELS[next.action]}」`,
			});

			if (next.action === "notify") {
				if (resolved.userIds.length > 0) {
					await queueNotification(session, {
						kind: "cc",
						userIds: resolved.userIds,
						title: `审批超时提醒：${locked.subjectTitle}`,
						link: approvalInstanceLink(locked.id),
					});
				}
			} else if (next.action === "transfer") {
				// 先建新任务、再结束原任务：接收人已在该激活上处理过时任务唯一键冲突、
				// 新任务不会生成，此时若先结束原任务，该激活就零待办、实例永久卡住
				const created = await createApproveTasks(
					session,
					node,
					row.entrySeq,
					resolved.userIds,
					resolved.externalIds,
				);
				if (created === 0) {
					// 本级已由 claimed 推进，不会重复触发；原任务保持待处理，节点仍可推进
					logger.warn(
						{
							instanceId: instance.id,
							nodeId: row.nodeId,
							entrySeq: row.entrySeq,
						},
						"升级转交接收人已有该激活的任务，本级转交跳过",
					);
					return null;
				}
				// 转交成立：原任务带「无结论」完成，不计入会签应完成人数
				await tx
					.update(approvalTask)
					.set({ status: "done", completedAt: now, updatedAt: now })
					.where(eq(approvalTask.id, claimed.id));
				await completeApprovalTodos([claimed.id], tx);
			} else if (next.action === "add_sign") {
				await createApproveTasks(
					session,
					node,
					row.entrySeq,
					resolved.userIds,
					resolved.externalIds,
				);
			} else {
				const decision = next.action === "auto_approve" ? "approve" : "reject";
				await tx
					.update(approvalTask)
					.set({ status: "done", decision, completedAt: now, updatedAt: now })
					.where(eq(approvalTask.id, claimed.id));
				await completeApprovalTodos([claimed.id], tx);
				await insertRecord(session, {
					action: decision === "approve" ? "auto_approve" : "auto_reject",
					nodeId: row.nodeId,
					entrySeq: row.entrySeq,
					taskId: claimed.id,
					comment: "超时升级达到自动决议条件",
				});
				await finalizeNode(session, node, row.entrySeq);
			}
			return session.outbox;
		});
		if (!outbox) {
			if (skipReason) {
				logger.warn(
					{ instanceId: instance.id, nodeId: row.nodeId, reason: skipReason },
					"审批超时升级跳过本级",
				);
				notifyOps({
					eventKey: "approval-escalation-no-target",
					title: "审批超时升级未解析到接收人",
					content: `实例 ${instance.id}、节点 ${row.nodeId}：${skipReason}`,
				});
			}
			continue;
		}
		escalated += 1;
		await flushApprovalOutbox(outbox);
		await syncApprovalOutcomeForInstance(instance.id);
	}

	if (escalated > 0) {
		logOperation({
			operatorId: null,
			operatorName: "系统",
			operatorType: "system",
			module: "approval",
			action: "escalate",
			targetType: "approval_instance",
			detail: { escalated },
		});
	}
	return escalated;
}

/** 本轮应执行的升级级别：按口径把 afterHours 换算成绝对时刻后比较 */
function pickEscalationLevel(
	levels: readonly FlowEscalationLevel[],
	createdAt: Date,
	now: Date,
	calendar: CalendarMode | undefined,
	workCalendar: WorkCalendar,
	doneLevel: number,
): EscalationPick | null {
	for (const [index, level] of levels.entries()) {
		if (index + 1 <= doneLevel) continue;
		const dueAt =
			calendar === "workday"
				? addWorkHours(createdAt, level.afterHours, workCalendar)
				: new Date(createdAt.getTime() + level.afterHours * 60 * 60 * 1000);
		if (dueAt.getTime() <= now.getTime()) {
			return {
				index,
				afterHours: level.afterHours,
				action: level.action,
				comment: level.comment,
				target: level.target,
			};
		}
	}
	return null;
}

/** 令牌保留天数：终态实例的令牌超过该天数后清理，避免表无限增长 */
const TOKEN_RETENTION_DAYS = 30;

/**
 * 清理终态实例的令牌
 *
 * 实例本身、记录、任务、时间线与节点运行态都保留：详情页的节点状态、耗时与
 * 激活明细都由 `approval_node_run` 推导，删掉会让历史单据的进度显示变成空白。
 * 只有令牌（并发推进的运行时锚点）在终态实例上再无用途，可以回收。
 */
export async function cleanupFinishedTokens(
	retentionDays = TOKEN_RETENTION_DAYS,
): Promise<{ tokens: number }> {
	const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
	const finished = await db
		.select({ id: approvalInstance.id })
		.from(approvalInstance)
		.where(
			and(
				eq(approvalInstance.status, "finished"),
				lte(approvalInstance.completedAt, cutoff),
			),
		)
		.limit(500);
	if (finished.length === 0) return { tokens: 0 };
	const ids = finished.map((row) => row.id);
	const tokenResult = await db
		.delete(approvalToken)
		.where(inArray(approvalToken.instanceId, ids));
	return { tokens: tokenResult.rowCount ?? 0 };
}

/** 到期催办：一人一条汇总通知，6 小时内不重复 */
export async function nudgeOverdueApprovalTasks(limit = 200): Promise<number> {
	const now = new Date();
	const threshold = new Date(now.getTime() - NUDGE_INTERVAL_MS);
	const rows = await db
		.select({
			id: approvalTask.id,
			assigneeId: approvalTask.assigneeId,
			instanceId: approvalTask.instanceId,
		})
		.from(approvalTask)
		// 挂起的单据暂停催办，避免恢复前持续打扰
		.innerJoin(
			approvalInstance,
			eq(approvalInstance.id, approvalTask.instanceId),
		)
		.where(
			and(
				eq(approvalInstance.status, "running"),
				eq(approvalTask.status, "pending"),
				eq(approvalTask.kind, "approve"),
				isNotNull(approvalTask.assigneeId),
				isNotNull(approvalTask.dueAt),
				lte(approvalTask.dueAt, now),
				or(isNull(approvalTask.nudgedAt), lt(approvalTask.nudgedAt, threshold)),
			),
		)
		.limit(limit);

	const targets = rows.filter((row) => Boolean(row.assigneeId));
	if (targets.length === 0) return 0;

	const ids = targets.map((row) => row.id);
	const nudged = await db
		.update(approvalTask)
		.set({ nudgedAt: now, updatedAt: now })
		.where(
			and(inArray(approvalTask.id, ids), eq(approvalTask.status, "pending")),
		)
		.returning({ id: approvalTask.id, instanceId: approvalTask.instanceId });

	const instanceIds = [...new Set(nudged.map((row) => row.instanceId))];
	const instances = await db
		.select({
			id: approvalInstance.id,
			title: approvalInstance.subjectTitle,
		})
		.from(approvalInstance)
		.where(inArray(approvalInstance.id, instanceIds));
	const titleById = new Map(instances.map((row) => [row.id, row.title]));

	const byAssignee = new Map<string, string[]>();
	for (const row of targets) {
		if (!row.assigneeId) continue;
		const list = byAssignee.get(row.assigneeId) ?? [];
		list.push(titleById.get(row.instanceId) ?? "审批待办");
		byAssignee.set(row.assigneeId, list);
	}
	await notifyApprovalNudge(byAssignee, APPROVAL_TODO_PATH);
	logOperation({
		operatorId: null,
		operatorName: "系统",
		operatorType: "system",
		module: "approval",
		action: "nudge",
		targetType: "approval_task",
		detail: { count: targets.length },
	});
	return targets.length;
}

/**
 * 定时任务入口：自动决议 + 延时激活 + 升级 + 催办 + 回写补偿 + 编排重试 + 令牌回收
 *
 * 每段独立容错：一段失败（如某流程配置异常导致推进抛错）不能让同一轮后续段全部跳过，
 * 否则催办、回写补偿与令牌回收会一起停摆。失败记 error 日志并按「零结果」继续。
 */
export async function maintainApprovals(): Promise<{
	autoDecided: number;
	delayActivated: number;
	escalated: number;
	nudged: number;
	resynced: number;
	chainRetried: number;
	cleanedTokens: number;
}> {
	const safe = async <T>(
		name: string,
		task: () => Promise<T>,
		fallback: T,
	): Promise<T> => {
		try {
			return await task();
		} catch (error) {
			logger.error({ err: error, segment: name }, "审批维护任务分段失败");
			return fallback;
		}
	};

	const autoDecided = await safe(
		"autoDecideOverdueTasks",
		autoDecideOverdueTasks,
		0,
	);
	const delayActivated = await safe("activateDueDelays", activateDueDelays, 0);
	const escalated = await safe("escalateOverdueTasks", escalateOverdueTasks, 0);
	const nudged = await safe(
		"nudgeOverdueApprovalTasks",
		nudgeOverdueApprovalTasks,
		0,
	);
	const resynced = await safe(
		"syncFailedApprovalOutcomes",
		syncFailedApprovalOutcomes,
		0,
	);
	const chainRetried = await safe(
		"retryFailedChainRuns",
		retryFailedChainRuns,
		0,
	);
	const cleaned = await safe("cleanupFinishedTokens", cleanupFinishedTokens, {
		tokens: 0,
	});

	return {
		autoDecided,
		delayActivated,
		escalated,
		nudged,
		resynced,
		chainRetried,
		cleanedTokens: cleaned.tokens,
	};
}
