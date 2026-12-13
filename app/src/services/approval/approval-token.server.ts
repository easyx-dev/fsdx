/**
 * 审批执行令牌服务：推进过程中令牌的创建、挂起、消费与汇合判定
 *
 * 所有函数都在调用方事务内执行。令牌是唯一的进度事实来源：
 * 实例不再靠单个 currentNodeId 表示走到哪，而是由一组令牌共同决定——
 * 并行分支各自持有令牌，回退会给同一节点生成递增的 entrySeq。
 *
 * 汇合计数与死路径在这里实时推导，不维护冗余计数列：判定规则见
 * `@fsdx/approval/schema` 的 decideJoin。
 */

import { decideJoin, type JoinDecision } from "@fsdx/approval/schema";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Db, Tx } from "#/db/index";
import { type ApprovalTokenState, approvalToken } from "#/db/schema";

/** 只读查询可在事务内也可直接走连接池 */
type Executor = Db | Tx;

export type ApprovalTokenRow = typeof approvalToken.$inferSelect;

/** 令牌落点：实例内的一个执行位置 */
export interface TokenSeed {
	readonly nodeId: string;
	/** 该节点本轮第几次进入；由引擎在进入时分配，种子可不带 */
	readonly entrySeq?: number;
	/** 所属并行分支组，主链路为空 */
	readonly splitGroupId?: string | null;
	/** 延时节点等待截止 */
	readonly dueAt?: Date | null;
	readonly parentTokenId?: string | null;
}

/** 下一次进入该节点的序号：已存在则 +1，用于回退重入 */
export async function nextEntrySeq(
	tx: Executor,
	input: { instanceId: string; nodeId: string; round: number },
): Promise<number> {
	const [row] = await tx
		.select({
			max: sql<number>`coalesce(max(${approvalToken.entrySeq}), 0)::int`,
		})
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, input.instanceId),
				eq(approvalToken.nodeId, input.nodeId),
				eq(approvalToken.round, input.round),
			),
		);
	return (row?.max ?? 0) + 1;
}

/** 批量创建令牌，返回新建的行 */
export async function createTokens(
	tx: Executor,
	instanceId: string,
	round: number,
	seeds: readonly TokenSeed[],
): Promise<ApprovalTokenRow[]> {
	if (seeds.length === 0) return [];
	return tx
		.insert(approvalToken)
		.values(
			seeds.map((seed) => ({
				instanceId,
				nodeId: seed.nodeId,
				round,
				entrySeq: seed.entrySeq ?? 1,
				state: "waiting" as ApprovalTokenState,
				splitGroupId: seed.splitGroupId ?? null,
				dueAt: seed.dueAt ?? null,
				parentTokenId: seed.parentTokenId ?? null,
			})),
		)
		.returning();
}

/** 取某节点某次进入上的令牌（汇合节点会同时挂多条） */
export async function listTokensAtNode(
	tx: Executor,
	input: {
		instanceId: string;
		nodeId: string;
		round: number;
		entrySeq: number;
	},
): Promise<ApprovalTokenRow[]> {
	return tx
		.select()
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, input.instanceId),
				eq(approvalToken.nodeId, input.nodeId),
				eq(approvalToken.round, input.round),
				eq(approvalToken.entrySeq, input.entrySeq),
			),
		);
}

/** 令牌列表（实例本轮全部），供进度构建与收尾判定 */
export async function listRoundTokens(
	tx: Executor,
	instanceId: string,
	round: number,
): Promise<ApprovalTokenRow[]> {
	return tx
		.select()
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, instanceId),
				eq(approvalToken.round, round),
			),
		);
}

/** 更新延时节点的等待截止时间（进入节点时写入） */
export async function setTokenDueAt(
	tx: Executor,
	tokenIds: readonly string[],
	dueAt: Date | null,
): Promise<void> {
	if (tokenIds.length === 0) return;
	await tx
		.update(approvalToken)
		.set({ dueAt, updatedAt: new Date() })
		.where(inArray(approvalToken.id, [...tokenIds]));
}

/** 消费令牌：节点已完成并已产生后继 */
export async function consumeTokens(
	tx: Executor,
	tokenIds: readonly string[],
): Promise<void> {
	if (tokenIds.length === 0) return;
	await tx
		.update(approvalToken)
		.set({ state: "consumed", updatedAt: new Date() })
		.where(inArray(approvalToken.id, [...tokenIds]));
}

/** 取消实例本轮的全部活跃令牌（终止 / 驳回 / 回退前清理） */
export async function cancelWaitingTokens(
	tx: Executor,
	input: {
		instanceId: string;
		round: number;
		exceptTokenIds?: readonly string[];
	},
): Promise<void> {
	const except = input.exceptTokenIds ?? [];
	await tx
		.update(approvalToken)
		.set({ state: "cancelled", updatedAt: new Date() })
		.where(
			and(
				eq(approvalToken.instanceId, input.instanceId),
				eq(approvalToken.round, input.round),
				eq(approvalToken.state, "waiting"),
				except.length > 0
					? notInArray(approvalToken.id, [...except])
					: undefined,
			),
		);
}

/** 本轮是否还有等待中的令牌：没有则实例可以收尾 */
export async function hasWaitingTokens(
	tx: Executor,
	instanceId: string,
	round: number,
): Promise<boolean> {
	const [row] = await tx
		.select({ id: approvalToken.id })
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, instanceId),
				eq(approvalToken.round, round),
				eq(approvalToken.state, "waiting"),
			),
		)
		.limit(1);
	return Boolean(row);
}

/** 到点的延时令牌（定时任务激活用） */
export async function listDueDelayTokens(
	tx: Executor,
	limit: number,
): Promise<ApprovalTokenRow[]> {
	return tx
		.select()
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.state, "waiting"),
				sql`${approvalToken.dueAt} is not null`,
				sql`${approvalToken.dueAt} <= now()`,
			),
		)
		.limit(limit);
}

/**
 * 汇合判定：把分支组内的令牌状态交给纯函数决定是否放行
 *
 * 分支仍在处理（waiting 且不在汇合节点）→ 等待；
 * 抵达汇合（waiting 且在汇合节点）或已在别处结束（consumed / cancelled）→ 不阻塞。
 *
 * 必须按 round 过滤：`splitGroupId` 只由「分流节点 + entrySeq」构成，重提后同名分组
 * 会与上一轮令牌混在一起，判定会读到历史轮的残留。
 */
export async function evaluateJoinGroup(
	tx: Executor,
	input: {
		instanceId: string;
		round: number;
		splitGroupId: string;
		joinNodeId: string;
	},
): Promise<JoinDecision> {
	const rows = await tx
		.select({
			state: approvalToken.state,
			nodeId: approvalToken.nodeId,
		})
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, input.instanceId),
				eq(approvalToken.round, input.round),
				eq(approvalToken.splitGroupId, input.splitGroupId),
			),
		);
	return decideJoin(
		rows.map((row) => ({
			state: row.state,
			atJoin: row.nodeId === input.joinNodeId,
		})),
	);
}

/** 分支组内仍停在汇合节点的令牌（放行时一并消费） */
export async function listTokensAtJoin(
	tx: Executor,
	input: {
		instanceId: string;
		round: number;
		splitGroupId: string;
		joinNodeId: string;
	},
): Promise<ApprovalTokenRow[]> {
	return tx
		.select()
		.from(approvalToken)
		.where(
			and(
				eq(approvalToken.instanceId, input.instanceId),
				eq(approvalToken.round, input.round),
				eq(approvalToken.splitGroupId, input.splitGroupId),
				eq(approvalToken.nodeId, input.joinNodeId),
				eq(approvalToken.state, "waiting"),
			),
		);
}
