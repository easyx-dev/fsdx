/**
 * 审批执行令牌
 *
 * 一个令牌代表「流程执行到达的某个位置」。实例不再靠单个 currentNodeId 表示进度，
 * 而是同时拥有若干令牌：并行分支各自持有令牌，回退会给同一节点生成新的 entrySeq。
 *
 * 令牌生命周期：waiting（停在节点等待）→ consumed（节点完成、后继已生成）；任何时刻可被 cancelled。
 * 并行汇合的到达数与死路径由令牌表实时推导，不额外维护计数列。
 *
 * 运行期派生表：终态实例的令牌超过保留期由定时任务**物理删除**，故不设 deleted_at
 * （见 `.agents/skills/db-schema/SKILL.md` 的「运行期派生表的删除例外」）。
 */
import {
	index,
	integer,
	pgTable,
	timestamp,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";
import { approvalInstance } from "./approval";
import { pk, timestamps } from "./columns";

/** 令牌状态：停在节点等待 / 节点已完成 / 已取消 */
export type ApprovalTokenState = "waiting" | "consumed" | "cancelled";

export const approvalToken = pgTable(
	"approval_token",
	{
		...pk(),
		instanceId: uuid("instance_id")
			.references(() => approvalInstance.id)
			.notNull(),
		nodeId: varchar("node_id", { length: 64 }).notNull(),
		/** 整单重提轮次 */
		round: integer("round").notNull(),
		/** 同轮内该节点第几次进入：回退重入时递增 */
		entrySeq: integer("entry_seq").notNull(),
		state: varchar("state", { length: 16 })
			.$type<ApprovalTokenState>()
			.default("waiting")
			.notNull(),
		/** 所属并行分支组（splitNodeId#entrySeq），主链路为空 */
		splitGroupId: varchar("split_group_id", { length: 100 }),
		/** 延时节点等待截止；到点由定时任务激活 */
		dueAt: timestamp("due_at", { withTimezone: true }),
		/** 来源令牌：回溯分支与回退路径 */
		parentTokenId: uuid("parent_token_id"),
		...timestamps(),
	},
	(table) => [
		index("idx_approval_token_instance").on(
			table.instanceId,
			table.round,
			table.state,
		),
		index("idx_approval_token_node").on(
			table.instanceId,
			table.nodeId,
			table.round,
			table.entrySeq,
		),
		index("idx_approval_token_group").on(table.instanceId, table.splitGroupId),
		index("idx_approval_token_due").on(table.state, table.dueAt),
	],
);
