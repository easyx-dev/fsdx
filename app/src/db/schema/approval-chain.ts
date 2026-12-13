/**
 * 跨表单编排：把「A 单据审批通过后自动发起 B 单据」显式建模为可配置规则
 *
 * 编排挂在实例终态回写之后执行，适配器仍只负责本主体的读写。一条源实例对一条规则
 * 最多触发一次（approval_chain_run 的 (source_instance_id, chain_id) 唯一键即幂等锚点），
 * 失败行保留 attempts 与 last_error，由定时任务重试。
 */

import type { JsonValue } from "@fsdx/form-engine/schema";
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
import type { ApprovalInstanceResult } from "./approval";
import { approvalFlow, approvalInstance } from "./approval";
import { pk, softDelete, sortable, timestamps } from "./columns";

/** 触发条件的结果口径：任一终态或指定终态 */
export type ApprovalChainTriggerResult = ApprovalInstanceResult | "any";

/** 字段映射：把源主体字段值带到目标主体 */
export interface ApprovalChainFieldMapping {
	/** 源主体字段 key */
	readonly from: string;
	/** 目标主体字段 key */
	readonly to: string;
}

/** 编排动作：目标主体与初始值 */
export interface ApprovalChainAction {
	/** 字段映射 */
	readonly mappings: readonly ApprovalChainFieldMapping[];
	/** 固定写入目标主体的值（不依赖源单据） */
	readonly fixedValues?: Readonly<Record<string, JsonValue>>;
}

export const approvalChain = pgTable(
	"approval_chain",
	{
		...pk(),
		name: varchar("name", { length: 100 }).notNull(),
		description: text("description"),
		/** 触发源：主体类型 + 可选单据（为空表示该类型全部） */
		sourceSubjectType: varchar("source_subject_type", { length: 64 }).notNull(),
		sourceSubjectId: varchar("source_subject_id", { length: 200 }),
		/** 触发终态：any 表示任一终态 */
		triggerResult: varchar("trigger_result", { length: 16 })
			.$type<ApprovalChainTriggerResult>()
			.default("approved")
			.notNull(),
		/** 目标主体 */
		targetSubjectType: varchar("target_subject_type", { length: 64 }).notNull(),
		/** 目标单据：为空表示按该类型的默认绑定发起 */
		targetSubjectId: varchar("target_subject_id", { length: 200 }),
		/** 指定目标流程；为空则按目标主体的绑定解析 */
		targetFlowId: uuid("target_flow_id").references(() => approvalFlow.id),
		/** 发起时使用的绑定 key（如表单定义 id） */
		bindingKey: varchar("binding_key", { length: 200 }),
		/** 字段映射与固定值 */
		action: jsonb("action").$type<ApprovalChainAction>().notNull(),
		isEnabled: boolean("is_enabled").default(true).notNull(),
		...sortable(),
		...timestamps(),
		...softDelete(),
	},
	(table) => [
		index("idx_approval_chain_source").on(
			table.sourceSubjectType,
			table.sourceSubjectId,
		),
		index("idx_approval_chain_target").on(table.targetSubjectType),
	],
);

/** 运行状态：进行中 / 已成功发起 / 失败待重试 */
export type ApprovalChainRunStatus = "running" | "succeeded" | "failed";

export const approvalChainRun = pgTable(
	"approval_chain_run",
	{
		...pk(),
		chainId: uuid("chain_id")
			.references(() => approvalChain.id)
			.notNull(),
		sourceInstanceId: uuid("source_instance_id")
			.references(() => approvalInstance.id)
			.notNull(),
		status: varchar("status", { length: 16 })
			.$type<ApprovalChainRunStatus>()
			.default("running")
			.notNull(),
		/** 成功发起的目标实例 */
		targetInstanceId: uuid("target_instance_id").references(
			() => approvalInstance.id,
		),
		/**
		 * 已创建的目标单据 id：建单与发起分两步且不在同一事务，
		 * 落库后重试才能复用同一条单据，不会重复建单
		 */
		targetSubjectId: varchar("target_subject_id", { length: 200 }),
		attempts: integer("attempts").default(1).notNull(),
		lastError: text("last_error"),
		triggeredAt: timestamp("triggered_at", { withTimezone: true })
			.defaultNow()
			.notNull(),
		finishedAt: timestamp("finished_at", { withTimezone: true }),
		...timestamps(),
	},
	(table) => [
		uniqueIndex("uq_approval_chain_run").on(
			table.sourceInstanceId,
			table.chainId,
		),
		// 复合唯一索引以 source_instance_id 打头，服务不了按规则统计/级联清理
		index("idx_approval_chain_run_chain").on(table.chainId),
		index("idx_approval_chain_run_status").on(table.status, table.triggeredAt),
	],
);
