/**
 * 审批引擎数据表
 *
 * 设计要点：
 * 1. 模板三件套（元数据 / 不可变版本 / 单份草稿）与表单定义同构，但生命周期独立——
 *    审批是通用能力，不绑定任何业务表；
 * 2. 实例冻结 flowSnapshot 与受理时基线 baseSnapshot（当前值单独存 currentSnapshot）：
 *    模板改版与业务数据变动都不会让在途单据变形；
 * 3. 任务、节点运行态、审批记录三层分离：任务承载「谁要处理」，节点运行态承载会签进度与耗时，
 *    记录只增不改（不给 update/delete 服务）。
 */

import type {
	ApprovalAction,
	ApprovalFlowConfig,
	ApprovalInstanceResult,
	ApprovalInstanceStatus,
	ApprovalNodeRunStatus,
	ApprovalTaskStatus,
	FlowFieldChange,
} from "@fsdx/approval/schema";
import type { JsonValue } from "@fsdx/form-engine/schema";
import { sql } from "drizzle-orm";
import {
	boolean,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { clientUser } from "./client-user";
import { pk, softDelete, sortable, timestamps } from "./columns";

/** 流程模板元数据（发布指针 + 排序） */
export const approvalFlow = pgTable(
	"approval_flow",
	{
		...pk(),
		/** 业务标识：跨环境稳定，供绑定与外部引用 */
		code: varchar("code", { length: 64 }).notNull(),
		name: varchar("name", { length: 100 }).notNull(),
		description: text("description"),
		/** 主体类型：form_instance / news / *（不限定） */
		subjectType: varchar("subject_type", { length: 64 }).default("*").notNull(),
		isPublished: boolean("is_published").default(false).notNull(),
		/** 最近发布版本，不建外键（与表单定义同口径） */
		publishedVersionId: uuid("published_version_id"),
		...sortable(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		uniqueIndex("uq_approval_flow_code")
			.on(table.code)
			.where(sql`${table.deletedAt} is null`),
		index("idx_approval_flow_subject").on(table.subjectType),
	],
);

/** 不可变发布版本：在途实例按此快照推进 */
export const approvalFlowVersion = pgTable(
	"approval_flow_version",
	{
		...pk(),
		flowId: uuid("flow_id")
			.references(() => approvalFlow.id)
			.notNull(),
		version: integer("version").notNull(),
		config: jsonb("config").$type<ApprovalFlowConfig>().notNull(),
		createdBy: uuid("created_by"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		uniqueIndex("uq_approval_flow_version").on(table.flowId, table.version),
	],
);

/** 单份可变草稿：保存在线内容不影响已发布版本 */
export const approvalFlowDraft = pgTable(
	"approval_flow_draft",
	{
		...pk(),
		flowId: uuid("flow_id")
			.references(() => approvalFlow.id)
			.notNull(),
		version: integer("version").notNull(),
		baseVersion: integer("base_version").default(0).notNull(),
		config: jsonb("config").$type<ApprovalFlowConfig>().notNull(),
		updatedBy: uuid("updated_by"),
		...timestamps(),
	},
	(table) => [uniqueIndex("uq_approval_flow_draft").on(table.flowId)],
);

/** 绑定形态：走指定流程 / 明确不走审批（不再回落该类型的默认流程） */
export type ApprovalBindingKind = "flow" | "none";

/**
 * 主体绑定：subjectType + subjectId 精确匹配优先，subjectId 为空表示该类型的默认流程
 * 表单场景 subjectId 是「表单定义 id」，新闻场景是分类/类型 id，外部主体可不绑定。
 */
export const approvalBinding = pgTable(
	"approval_binding",
	{
		...pk(),
		subjectType: varchar("subject_type", { length: 64 }).notNull(),
		subjectId: varchar("subject_id", { length: 200 }),
		/** 目标流程；kind=none 时为空 */
		flowId: uuid("flow_id").references(() => approvalFlow.id),
		/** none 表示明确关闭审批；flow 表示按 flowId 走流程 */
		kind: varchar("kind", { length: 16 })
			.$type<ApprovalBindingKind>()
			.default("flow")
			.notNull(),
		isEnabled: boolean("is_enabled").default(true).notNull(),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_approval_binding_target")
			.on(table.subjectType, table.subjectId)
			.where(sql`${table.subjectId} is not null`),
		uniqueIndex("uq_approval_binding_default")
			.on(table.subjectType)
			.where(sql`${table.subjectId} is null`),
		index("idx_approval_binding_flow").on(table.flowId),
	],
);

/** 实例状态与结束原因的口径由审批包统一声明，避免两端各写一份枚举 */
export type {
	ApprovalInstanceResult,
	ApprovalInstanceStatus,
	ApprovalNodeRunStatus,
	ApprovalTaskStatus,
} from "@fsdx/approval/schema";

/** 提交人类型：内部客户端、管理端代提交、外部系统 */
export type ApprovalSubmitterKind = "client" | "admin" | "external";

/** 外部提交人快照 */
export interface ApprovalExternalActor {
	externalId?: string;
	name?: string;
}

/** 审批实例：一次提交产生的流转单据 */
export const approvalInstance = pgTable(
	"approval_instance",
	{
		...pk(),
		flowId: uuid("flow_id")
			.references(() => approvalFlow.id)
			.notNull(),
		flowVersion: integer("flow_version").notNull(),
		/** 启动时冻结的流程快照：模板改版不影响在途单据 */
		flowSnapshot: jsonb("flow_snapshot").$type<ApprovalFlowConfig>().notNull(),
		subjectType: varchar("subject_type", { length: 64 }).notNull(),
		/** 业务主体 id（表单实例 id / 新闻 id / 外部单据号） */
		subjectId: varchar("subject_id", { length: 200 }).notNull(),
		subjectTitle: varchar("subject_title", { length: 200 }).notNull(),
		/** 业务侧详情页地址（站内路由或外部 URL） */
		subjectUrl: varchar("subject_url", { length: 500 }),
		/** 启动时的主体字段快照（本轮基线，重提时重置） */
		baseSnapshot: jsonb("base_snapshot")
			.$type<Record<string, JsonValue>>()
			.notNull(),
		/** 当前值：审批人改字段后更新，用于「审批前后对比」 */
		currentSnapshot: jsonb("current_snapshot")
			.$type<Record<string, JsonValue>>()
			.notNull(),
		/** 业务侧版本标识（如表单实例修订号），用于检测审批期间被外部修改 */
		subjectRevision: varchar("subject_revision", { length: 100 }),
		submitterId: uuid("submitter_id"),
		submitterKind: varchar("submitter_kind", { length: 16 })
			.$type<ApprovalSubmitterKind>()
			.default("client")
			.notNull(),
		submitterExternal:
			jsonb("submitter_external").$type<ApprovalExternalActor>(),
		/** 外部审批人名单：external 规则在启动时由调用方提供 */
		externalApprovers: jsonb("external_approvers").$type<string[]>(),
		status: varchar("status", { length: 16 })
			.$type<ApprovalInstanceStatus>()
			.default("running")
			.notNull(),
		result: varchar("result", { length: 16 }).$type<ApprovalInstanceResult>(),
		/** 挂起时间与原因：挂起期间任务不可处理，超时与催办暂停 */
		suspendedAt: timestamp("suspended_at", { withTimezone: true }),
		suspendReason: varchar("suspend_reason", { length: 200 }),
		/** 重提轮次：退回/撤回后重提加一，历史记录保留 */
		round: integer("round").default(1).notNull(),
		submittedAt: timestamp("submitted_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		/** 终态回写业务失败时的标记：由定时任务补偿并告警 */
		outcomeSyncError: text("outcome_sync_error"),
		/** 终态回写成功时间：为空表示尚未回写，用于崩溃窗口补偿 */
		outcomeSyncedAt: timestamp("outcome_synced_at", { withTimezone: true }),
		/** 外部系统创建的幂等键（部分唯一索引） */
		idempotencyKey: varchar("idempotency_key", { length: 100 }),
		callbackUrl: varchar("callback_url", { length: 500 }),
		callbackClientId: uuid("callback_client_id"),
		...timestamps(),
	},
	(table) => [
		index("idx_approval_instance_status").on(
			table.status,
			table.createdAt.desc(),
		),
		index("idx_approval_instance_subject").on(
			table.subjectType,
			table.subjectId,
		),
		index("idx_approval_instance_submitter").on(table.submitterId),
		uniqueIndex("uq_approval_instance_idempotency")
			.on(table.idempotencyKey)
			.where(sql`${table.idempotencyKey} is not null`),
	],
);

/**
 * 节点运行态：承载会签进度、条件跳过与节点耗时统计
 *
 * 不做物理回收：详情页的节点状态、耗时与激活明细都由本表推导，删掉会让历史单据的进度显示变空白。
 * 因此本表与「运行期派生表」不同——它同时是进度事实来源，只随实例保留。
 */
export const approvalNodeRun = pgTable(
	"approval_node_run",
	{
		...pk(),
		instanceId: uuid("instance_id")
			.references(() => approvalInstance.id)
			.notNull(),
		nodeId: varchar("node_id", { length: 64 }).notNull(),
		round: integer("round").notNull(),
		/** 同轮内该节点第几次进入：回退重入递增，与 round 一起构成节点运行唯一键 */
		entrySeq: integer("entry_seq").default(1).notNull(),
		status: varchar("status", { length: 16 })
			.$type<ApprovalNodeRunStatus>()
			.default("pending")
			.notNull(),
		startedAt: timestamp("started_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		skipReason: varchar("skip_reason", { length: 200 }),
	},
	(table) => [
		uniqueIndex("uq_approval_node_run").on(
			table.instanceId,
			table.nodeId,
			table.round,
			table.entrySeq,
		),
		index("idx_approval_node_run_instance").on(table.instanceId, table.round),
	],
);

/** 任务类型：审批任务 / 抄送（抄送不产生待办，创建即完成） */
export type ApprovalTaskKind = "approve" | "cc";

/** 超时决议 */
export type ApprovalAutoDecide = "none" | "approve" | "reject";

/** 审批任务：一条任务 = 一个审批人对一个节点的一次处理 */
export const approvalTask = pgTable(
	"approval_task",
	{
		...pk(),
		instanceId: uuid("instance_id")
			.references(() => approvalInstance.id)
			.notNull(),
		nodeId: varchar("node_id", { length: 64 }).notNull(),
		round: integer("round").notNull(),
		/** 同轮内该节点第几次进入：回退重入时为新一批任务 */
		entrySeq: integer("entry_seq").default(1).notNull(),
		/** 内部审批人（外部审批人此列为空） */
		assigneeId: uuid("assignee_id").references(() => clientUser.id),
		/** 外部审批人快照 { externalId, name } */
		assigneeExternal: jsonb("assignee_external").$type<ApprovalExternalActor>(),
		kind: varchar("kind", { length: 16 })
			.$type<ApprovalTaskKind>()
			.default("approve")
			.notNull(),
		status: varchar("status", { length: 16 })
			.$type<ApprovalTaskStatus>()
			.default("pending")
			.notNull(),
		/** 处理结论：同意 / 驳回（待处理时为空） */
		decision: varchar("decision", { length: 16 }).$type<"approve" | "reject">(),
		dueAt: timestamp("due_at", { withTimezone: true }),
		/** 最近一次催办时间：定时任务据此幂等，避免重复轰炸 */
		nudgedAt: timestamp("nudged_at", { withTimezone: true }),
		/** 已执行的超时升级层级：0 表示未升级，逐级递增且不重复 */
		escalationLevel: integer("escalation_level").default(0).notNull(),
		autoDecide: varchar("auto_decide", { length: 16 })
			.$type<ApprovalAutoDecide>()
			.default("none")
			.notNull(),
		completedAt: timestamp("completed_at", { withTimezone: true }),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_approval_task_assignee")
			.on(
				table.instanceId,
				table.nodeId,
				table.round,
				table.entrySeq,
				table.assigneeId,
			)
			.where(sql`${table.assigneeId} is not null`),
		uniqueIndex("uq_approval_task_external")
			.on(
				table.instanceId,
				table.nodeId,
				table.round,
				table.entrySeq,
				sql`(${table.assigneeExternal} ->> 'externalId')`,
			)
			.where(sql`${table.assigneeId} is null`),
		index("idx_approval_task_assignee_status").on(
			table.assigneeId,
			table.status,
		),
		index("idx_approval_task_instance").on(table.instanceId, table.round),
		// 超时扫描：只扫未完成的任务
		index("idx_approval_task_due").on(table.status, table.dueAt),
	],
);

/** 记录动作：取值由审批包统一声明 */
export type ApprovalRecordAction = ApprovalAction;

/** 操作者类型 */
export type ApprovalActorKind = "client" | "admin" | "system" | "external";

/** 审批记录：只增不改，详情页时间线与审计共用 */
export const approvalRecord = pgTable(
	"approval_record",
	{
		...pk(),
		instanceId: uuid("instance_id")
			.references(() => approvalInstance.id)
			.notNull(),
		taskId: uuid("task_id").references(() => approvalTask.id),
		nodeId: varchar("node_id", { length: 64 }),
		round: integer("round").notNull(),
		/** 同轮内该节点第几次进入：回退重入后时间线据此区分多次到达 */
		entrySeq: integer("entry_seq").default(1).notNull(),
		action: varchar("action", { length: 32 })
			.$type<ApprovalRecordAction>()
			.notNull(),
		actorId: uuid("actor_id"),
		actorKind: varchar("actor_kind", { length: 16 })
			.$type<ApprovalActorKind>()
			.default("client")
			.notNull(),
		actorName: varchar("actor_name", { length: 100 }),
		/** 转交 / 加签的目标人 */
		targetUserId: uuid("target_user_id"),
		/** 回退到节点时的目标节点 */
		targetNodeId: varchar("target_node_id", { length: 64 }),
		comment: text("comment"),
		attachmentIds: jsonb("attachment_ids").$type<string[]>(),
		/** 本次动作造成的字段变更（审批前后对比的逐步明细） */
		changes: jsonb("changes").$type<FlowFieldChange[]>(),
		/** 动作完成后的主体快照（仅在有变更或提交时写入） */
		snapshotAfter: jsonb("snapshot_after").$type<Record<string, JsonValue>>(),
		createdAt: timestamp("created_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
	},
	(table) => [
		index("idx_approval_record_instance").on(table.instanceId, table.createdAt),
		index("idx_approval_record_action").on(table.action),
	],
);
