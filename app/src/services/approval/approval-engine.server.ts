/**
 * 审批推进引擎（服务端）：节点处理器与推进主循环
 *
 * 实例的进度由 `approval_token` 表示：一次推进 = 若干「进入节点」动作，
 * 引擎用工作队列逐个处理，节点处理器返回它产生的后继令牌种子。
 * 并行网关一次产出多条后继（令牌各自带分支组），汇合网关收齐同组令牌后放行；
 * 回退会给同一节点取新的 entrySeq，因此同一节点在同一轮里可以有多次激活。
 *
 * 会话级原语（收尾、记录、通知、节点运行态）见 approval-engine-session.server.ts。
 */

import {
	type ApproveNode,
	type DelayNode,
	decideNodeOutcome,
	describeNodeApprovers,
	type FlowNode,
	flowNodeById,
	type GatewayNode,
	selectNextEdges,
	shouldEnterAutoNode,
	splitGroupIdOf,
} from "@fsdx/approval/schema";
import { and, asc, eq } from "drizzle-orm";
import { type ApprovalTaskKind, approvalTask } from "#/db/schema";
import { completeApprovalTodos } from "#/services/todo/todo.server";
import { resolveApprovers } from "./approval-approver.server";
import {
	cancelTasks,
	createApproveTasks,
	type EngineSession,
	enterCcNode,
	finishInstance,
	insertRecord,
	nodeName,
	resolveDelayDueAt,
	runtimeContext,
	setNodeRun,
	skipNode,
} from "./approval-engine-session.server";
import {
	consumeTokens,
	createTokens,
	evaluateJoinGroup,
	hasWaitingTokens,
	listTokensAtJoin,
	listTokensAtNode,
	nextEntrySeq,
	setTokenDueAt,
	type TokenSeed,
} from "./approval-token.server";

export * from "./approval-engine-session.server";

/** 进入审批节点：解析审批人、处理自发自审策略、生成任务 */
async function enterApproveNode(
	session: EngineSession,
	node: ApproveNode,
	entrySeq: number,
): Promise<void> {
	const resolved = await resolveApprovers(node.approver, {
		subjectType: session.instance.subjectType,
		subjectId: session.instance.subjectId,
		submitterId: session.instance.submitterId,
		submitterKind: session.instance.submitterKind,
		values: session.instance.currentSnapshot,
		externalApprovers: session.externalApprovers,
	});

	const submitterId = session.instance.submitterId;
	const selfPolicy = node.selfPolicy ?? "auto";
	if (submitterId && resolved.userIds.includes(submitterId)) {
		if (selfPolicy === "auto" || selfPolicy === "skip") {
			const remaining = resolved.userIds.filter((id) => id !== submitterId);
			if (remaining.length === 0 && resolved.externalIds.length === 0) {
				await setNodeRun(session, node.id, entrySeq, "done");
				await insertRecord(session, {
					action: selfPolicy === "auto" ? "auto_approve" : "skip",
					nodeId: node.id,
					entrySeq,
					comment:
						selfPolicy === "auto"
							? "审批人即发起人，自动通过"
							: "审批人即发起人，已跳过",
				});
				return;
			}
			resolved.userIds = remaining;
		}
	}

	if (resolved.userIds.length === 0 && resolved.externalIds.length === 0) {
		if (session.flow.emptyApproverPolicy === "skip") {
			await skipNode(session, node, entrySeq, "未解析到审批人，按策略跳过");
			return;
		}
		throw new Error(
			`节点「${nodeName(node)}」未解析到审批人（${describeNodeApprovers(node).join("、")}）`,
		);
	}

	await setNodeRun(session, node.id, entrySeq, "pending");
	await createApproveTasks(
		session,
		node,
		entrySeq,
		resolved.userIds,
		resolved.externalIds,
	);
}

/** 解析本次进入使用的 entrySeq：汇合节点复用同组已有的激活序号 */
async function resolveEntrySeq(
	session: EngineSession,
	node: FlowNode,
	seed: TokenSeed,
): Promise<number> {
	if (seed.entrySeq) return seed.entrySeq;
	if (
		node.kind === "gateway" &&
		node.direction === "join" &&
		seed.splitGroupId
	) {
		const existing = await listTokensAtJoin(session.tx, {
			instanceId: session.instance.id,
			round: session.instance.round,
			splitGroupId: seed.splitGroupId,
			joinNodeId: node.id,
		});
		if (existing.length > 0) return existing[0].entrySeq;
	}
	const cacheKey = node.id;
	const cached = session.entrySeqCache.get(cacheKey);
	if (cached !== undefined) {
		const next = cached + 1;
		session.entrySeqCache.set(cacheKey, next);
		return next;
	}
	const initial = await nextEntrySeq(session.tx, {
		instanceId: session.instance.id,
		nodeId: node.id,
		round: session.instance.round,
	});
	session.entrySeqCache.set(cacheKey, initial);
	return initial;
}

/** 节点完成后沿出边产生后继令牌种子 */
function successors(
	session: EngineSession,
	node: FlowNode,
	seed: TokenSeed,
	options: { clearSplitGroup?: boolean } = {},
): TokenSeed[] {
	const edges = selectNextEdges(session.flow, node.id, runtimeContext(session));
	if (edges.length === 0) {
		throw new Error(`节点「${nodeName(node)}」没有可走的连线`);
	}
	const groupId = options.clearSplitGroup ? null : (seed.splitGroupId ?? null);
	return edges.map((edge) => ({
		nodeId: edge.target,
		splitGroupId: groupId,
		parentTokenId: seed.parentTokenId ?? null,
	}));
}

/** 进入单个节点：建令牌、按类型处理，返回后继令牌种子 */
async function enterNode(
	session: EngineSession,
	seed: TokenSeed,
): Promise<TokenSeed[]> {
	const node = flowNodeById(session.flow, seed.nodeId);
	if (!node) throw new Error(`流程节点不存在：${seed.nodeId}`);
	const entrySeq = await resolveEntrySeq(session, node, seed);
	const [token] = await createTokens(
		session.tx,
		session.instance.id,
		session.instance.round,
		[{ ...seed, entrySeq }],
	);

	switch (node.kind) {
		case "start": {
			await setNodeRun(session, node.id, entrySeq, "done");
			await consumeTokens(session.tx, [token.id]);
			return successors(session, node, seed);
		}
		case "end": {
			await setNodeRun(session, node.id, entrySeq, "done");
			await consumeTokens(session.tx, [token.id]);
			return [];
		}
		case "auto": {
			const enter = shouldEnterAutoNode(node, runtimeContext(session));
			if (enter) {
				await setNodeRun(session, node.id, entrySeq, "done");
				await insertRecord(session, {
					action: "auto_approve",
					nodeId: node.id,
					entrySeq,
				});
			} else {
				await skipNode(session, node, entrySeq, "进入条件不满足");
			}
			await consumeTokens(session.tx, [token.id]);
			return successors(session, node, seed);
		}
		case "cc": {
			await enterCcNode(session, node, entrySeq);
			await consumeTokens(session.tx, [token.id]);
			return successors(session, node, seed);
		}
		case "delay": {
			await setNodeRun(session, node.id, entrySeq, "pending");
			await setTokenDueAt(
				session.tx,
				[token.id],
				await resolveDelayDueAt(node, session),
			);
			return [];
		}
		case "gateway":
			return enterGateway(session, node, seed, entrySeq, token.id);
		case "approve": {
			await enterApproveNode(session, node, entrySeq);
			// 节点处理完毕后由 finalizeNode 消费令牌并继续；跳过/自动通过时直接前行
			const pending = await session.tx
				.select({ id: approvalTask.id })
				.from(approvalTask)
				.where(
					and(
						eq(approvalTask.instanceId, session.instance.id),
						eq(approvalTask.nodeId, node.id),
						eq(approvalTask.round, session.instance.round),
						eq(approvalTask.entrySeq, entrySeq),
						eq(approvalTask.status, "pending"),
					),
				)
				.limit(1);
			if (pending.length > 0) return [];
			await consumeTokens(session.tx, [token.id]);
			return successors(session, node, seed);
		}
	}
}

/** 网关：分流扇出多个令牌，汇合收齐同组令牌后放行 */
async function enterGateway(
	session: EngineSession,
	node: GatewayNode,
	seed: TokenSeed,
	entrySeq: number,
	tokenId: string,
): Promise<TokenSeed[]> {
	if (node.direction === "split") {
		const groupId = splitGroupIdOf(node.id, entrySeq);
		await setNodeRun(session, node.id, entrySeq, "done");
		await consumeTokens(session.tx, [tokenId]);
		const edges = selectNextEdges(
			session.flow,
			node.id,
			runtimeContext(session),
		);
		if (edges.length === 0) {
			throw new Error(`分流网关「${nodeName(node)}」没有可用分支`);
		}
		return edges.map((edge) => ({
			nodeId: edge.target,
			splitGroupId: groupId,
			parentTokenId: tokenId,
		}));
	}

	await setNodeRun(session, node.id, entrySeq, "pending");
	const groupId = seed.splitGroupId;
	if (!groupId) {
		throw new Error(`汇合网关「${nodeName(node)}」缺少分支组，无法收齐分支`);
	}
	const join = await evaluateJoinGroup(session.tx, {
		instanceId: session.instance.id,
		round: session.instance.round,
		splitGroupId: groupId,
		joinNodeId: node.id,
	});
	if (!join.fire) return [];

	const arrived = await listTokensAtJoin(session.tx, {
		instanceId: session.instance.id,
		round: session.instance.round,
		splitGroupId: groupId,
		joinNodeId: node.id,
	});
	await consumeTokens(
		session.tx,
		arrived.map((row) => row.id),
	);
	await setNodeRun(session, node.id, entrySeq, "done");
	// 汇合后退出分支组：外层（如果还有）靠配对网关节点的分组辨识
	return successors(session, node, seed, { clearSplitGroup: true });
}

/** 引擎主循环：逐个处理令牌种子，直到队列空 */
export async function runEngine(
	session: EngineSession,
	seeds: readonly TokenSeed[],
): Promise<void> {
	const queue: TokenSeed[] = [...seeds];
	const limit = Math.max(64, session.flow.nodes.length * 8);
	let steps = 0;
	while (queue.length > 0) {
		if (++steps > limit) {
			throw new Error("流程推进异常：疑似存在环，已中断");
		}
		const seed = queue.shift() as TokenSeed;
		const produced = await enterNode(session, seed);
		queue.push(...produced);
	}

	if (session.conditionIssues.length > 0) {
		await insertRecord(session, {
			action: "condition_error",
			comment: session.conditionIssues.join("；"),
		});
		session.conditionIssues.length = 0;
	}

	if (session.instance.status !== "running") return;
	if (
		await hasWaitingTokens(
			session.tx,
			session.instance.id,
			session.instance.round,
		)
	) {
		return;
	}
	// 所有令牌都已走完（含分支各自结束）：实例通过
	await finishInstance(session, "approved");
}

/**
 * 从指定节点开始推进
 *
 * approve / delay 节点会停在原地等处理；其余节点处理完继续走向后继。
 */
export async function advanceFrom(
	session: EngineSession,
	fromNodeId: string,
): Promise<void> {
	await runEngine(session, [{ nodeId: fromNodeId }]);
}

/**
 * 节点结论计算：该节点某次激活的任务处理完后调用
 *
 * 按节点的会签策略判定；驳回终止整实例，通过则消费令牌并继续推进。
 */
export async function finalizeNode(
	session: EngineSession,
	node: ApproveNode,
	entrySeq: number,
): Promise<"pending" | "approve" | "reject"> {
	const tasks = await session.tx
		.select()
		.from(approvalTask)
		.where(
			and(
				eq(approvalTask.instanceId, session.instance.id),
				eq(approvalTask.nodeId, node.id),
				eq(approvalTask.round, session.instance.round),
				eq(approvalTask.entrySeq, entrySeq),
				eq(approvalTask.kind, "approve"),
			),
		)
		.orderBy(asc(approvalTask.createdAt));

	const decisions = tasks
		.filter((task) => task.status === "done" && task.decision)
		.map((task) => task.decision as "approve" | "reject");
	// 转交会留下「done 但无结论」的原任务，它不再计入应完成人数，
	// 否则节点永远等不到全员通过
	const expected = tasks.filter(
		(task) =>
			task.status !== "canceled" &&
			task.status !== "skipped" &&
			!(task.status === "done" && !task.decision),
	).length;
	const decision = decideNodeOutcome(
		node.mode,
		decisions,
		expected,
		node.rejectStrategy,
	);
	if (decision === "pending") return "pending";

	const pendingIds = tasks
		.filter((task) => task.status === "pending")
		.map((task) => task.id);
	await cancelTasks(session, pendingIds);
	await setNodeRun(session, node.id, entrySeq, "done");

	if (decision === "reject") {
		await finishInstance(session, "rejected");
		return "reject";
	}

	const tokens = await listTokensAtNode(session.tx, {
		instanceId: session.instance.id,
		nodeId: node.id,
		round: session.instance.round,
		entrySeq,
	});
	const waiting = tokens.filter((token) => token.state === "waiting");
	await consumeTokens(
		session.tx,
		waiting.map((token) => token.id),
	);
	const groupId = waiting[0]?.splitGroupId ?? null;
	const edges = selectNextEdges(session.flow, node.id, runtimeContext(session));
	if (edges.length === 0) {
		throw new Error(`节点「${nodeName(node)}」没有可走的连线`);
	}
	await runEngine(
		session,
		edges.map((edge) => ({ nodeId: edge.target, splitGroupId: groupId })),
	);
	return "approve";
}

/**
 * 延时节点到点激活：消费等待令牌并继续推进
 *
 * 由定时任务调用；分支组信息取自令牌行，避免汇合时丢失归属。
 */
export async function activateDelayNode(
	session: EngineSession,
	node: DelayNode,
	entrySeq: number,
	tokenIds: readonly string[],
	splitGroupId: string | null,
): Promise<void> {
	await setNodeRun(session, node.id, entrySeq, "done");
	await insertRecord(session, {
		action: "auto_approve",
		nodeId: node.id,
		entrySeq,
		comment: "延时到达，继续流转",
	});
	await consumeTokens(session.tx, tokenIds);
	const edges = selectNextEdges(session.flow, node.id, runtimeContext(session));
	if (edges.length === 0) {
		throw new Error(`延时节点「${nodeName(node)}」没有可走的连线`);
	}
	await runEngine(
		session,
		edges.map((edge) => ({ nodeId: edge.target, splitGroupId })),
	);
}

/** 完成任务并置待办为已完成（供任务服务调用） */
export async function completeTaskTodos(taskId: string): Promise<void> {
	await completeApprovalTodos([taskId]);
}

/** 任务的任务类型标签 */
export function taskKindLabel(kind: ApprovalTaskKind): string {
	return kind === "cc" ? "抄送" : "审批";
}
