/**
 * 执行令牌服务：进入序号、令牌增删改与汇合判定
 *
 * 服务本身只做 SQL 读写，因此用「可链式假执行器」替身捕获写入并回放查询结果，
 * 不触达真实数据库。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

/** 假执行器：每个方法返回自身，await 自身时按队列吐出结果 */
function createExecutor(rows: unknown[][] = []) {
	const queue = [...rows];
	const state: {
		values: unknown;
		set: unknown;
		updateCount: number;
		insertCount: number;
		selectCount: number;
		deleteCount: number;
	} = {
		values: undefined,
		set: undefined,
		updateCount: 0,
		insertCount: 0,
		selectCount: 0,
		deleteCount: 0,
	};
	const builder: Record<string, unknown> = {};
	for (const method of [
		"from",
		"where",
		"orderBy",
		"limit",
		"innerJoin",
		"for",
		"returning",
		"onConflictDoNothing",
	]) {
		builder[method] = vi.fn(() => builder);
	}
	builder.values = vi.fn((value: unknown) => {
		state.values = value;
		return builder;
	});
	builder.set = vi.fn((value: unknown) => {
		state.set = value;
		return builder;
	});
	Object.defineProperty(builder, "then", {
		value: (resolve: (value: unknown) => unknown) =>
			Promise.resolve(queue.shift() ?? []).then(resolve),
	});
	const executor = {
		select: vi.fn(() => {
			state.selectCount += 1;
			return builder;
		}),
		insert: vi.fn(() => {
			state.insertCount += 1;
			return builder;
		}),
		update: vi.fn(() => {
			state.updateCount += 1;
			return builder;
		}),
		delete: vi.fn(() => {
			state.deleteCount += 1;
			return builder;
		}),
	};
	return { executor: executor as never, state };
}

const {
	nextEntrySeq,
	createTokens,
	listTokensAtNode,
	listRoundTokens,
	setTokenDueAt,
	consumeTokens,
	cancelWaitingTokens,
	hasWaitingTokens,
	listDueDelayTokens,
	evaluateJoinGroup,
	listTokensAtJoin,
} = await import("../approval-token.server");

describe("approval-token", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe("nextEntrySeq", () => {
		it("无既有令牌时返回 1", async () => {
			const { executor } = createExecutor([[{ max: 0 }]]);
			await expect(
				nextEntrySeq(executor, {
					instanceId: "i1",
					nodeId: "approve_1",
					round: 1,
				}),
			).resolves.toBe(1);
		});

		it("已有进入记录时在其最大序号上递增", async () => {
			const { executor } = createExecutor([[{ max: 3 }]]);
			await expect(
				nextEntrySeq(executor, {
					instanceId: "i1",
					nodeId: "approve_1",
					round: 1,
				}),
			).resolves.toBe(4);
		});
	});

	describe("createTokens", () => {
		it("空种子不写库", async () => {
			const { executor, state } = createExecutor();
			await expect(createTokens(executor, "i1", 1, [])).resolves.toEqual([]);
			expect(state.insertCount).toBe(0);
		});

		it("写入令牌时带上分支组与等待状态", async () => {
			const { executor, state } = createExecutor([[{ id: "t1" }]]);
			const rows = await createTokens(executor, "i1", 2, [
				{
					nodeId: "approve_1",
					entrySeq: 1,
					splitGroupId: "gw_split#1",
					dueAt: null,
				},
			]);
			expect(rows).toEqual([{ id: "t1" }]);
			expect(state.values).toEqual([
				expect.objectContaining({
					instanceId: "i1",
					nodeId: "approve_1",
					round: 2,
					entrySeq: 1,
					state: "waiting",
					splitGroupId: "gw_split#1",
				}),
			]);
		});

		it("种子未给进入序号时兜底为 1", async () => {
			const { executor, state } = createExecutor([[{ id: "t1" }]]);
			await createTokens(executor, "i1", 1, [{ nodeId: "start" }]);
			expect(state.values).toEqual([expect.objectContaining({ entrySeq: 1 })]);
		});
	});

	describe("查询类方法", () => {
		it("按节点取令牌返回查询结果", async () => {
			const { executor } = createExecutor([[{ id: "t1" }]]);
			await expect(
				listTokensAtNode(executor, {
					instanceId: "i1",
					nodeId: "approve_1",
					round: 1,
					entrySeq: 1,
				}),
			).resolves.toEqual([{ id: "t1" }]);
		});

		it("按轮次取令牌返回查询结果", async () => {
			const { executor } = createExecutor([[{ id: "t2" }]]);
			await expect(listRoundTokens(executor, "i1", 1)).resolves.toEqual([
				{ id: "t2" },
			]);
		});

		it("取汇合节点上等待中的令牌", async () => {
			const { executor } = createExecutor([[{ id: "t3" }]]);
			await expect(
				listTokensAtJoin(executor, {
					instanceId: "i1",
					round: 1,
					splitGroupId: "gw#1",
					joinNodeId: "gw_join",
				}),
			).resolves.toEqual([{ id: "t3" }]);
		});

		it("取到点的延时令牌", async () => {
			const { executor } = createExecutor([[{ id: "t4" }]]);
			await expect(listDueDelayTokens(executor, 10)).resolves.toEqual([
				{ id: "t4" },
			]);
		});
	});

	describe("写入类方法", () => {
		it("设置截止时间：空列表不写库", async () => {
			const { executor, state } = createExecutor();
			await setTokenDueAt(executor, [], new Date());
			expect(state.updateCount).toBe(0);
		});

		it("设置截止时间：写入 dueAt", async () => {
			const { executor, state } = createExecutor();
			const dueAt = new Date("2026-01-01T00:00:00Z");
			await setTokenDueAt(executor, ["t1"], dueAt);
			expect(state.updateCount).toBe(1);
			expect(state.set).toEqual(expect.objectContaining({ dueAt }));
		});

		it("消费令牌：空列表不写库，非空写 consumed", async () => {
			const { executor, state } = createExecutor();
			await consumeTokens(executor, []);
			expect(state.updateCount).toBe(0);
			await consumeTokens(executor, ["t1", "t2"]);
			expect(state.updateCount).toBe(1);
			expect(state.set).toEqual(expect.objectContaining({ state: "consumed" }));
		});

		it("取消等待令牌：按实例与轮次更新", async () => {
			const { executor, state } = createExecutor();
			await cancelWaitingTokens(executor, { instanceId: "i1", round: 1 });
			expect(state.updateCount).toBe(1);
			expect(state.set).toEqual(
				expect.objectContaining({ state: "cancelled" }),
			);
		});

		it("取消时排除指定令牌也能正常执行", async () => {
			const { executor, state } = createExecutor();
			await cancelWaitingTokens(executor, {
				instanceId: "i1",
				round: 1,
				exceptTokenIds: ["t1"],
			});
			expect(state.updateCount).toBe(1);
		});
	});

	describe("hasWaitingTokens", () => {
		it("存在等待令牌时返回 true", async () => {
			const { executor } = createExecutor([[{ id: "t1" }]]);
			await expect(hasWaitingTokens(executor, "i1", 1)).resolves.toBe(true);
		});

		it("没有等待令牌时返回 false", async () => {
			const { executor } = createExecutor([[]]);
			await expect(hasWaitingTokens(executor, "i1", 1)).resolves.toBe(false);
		});
	});

	describe("evaluateJoinGroup", () => {
		it("分支仍在处理时不放行", async () => {
			const { executor } = createExecutor([
				[
					{ state: "waiting", nodeId: "gw_join" },
					{ state: "waiting", nodeId: "approve_right" },
				],
			]);
			const decision = await evaluateJoinGroup(executor, {
				instanceId: "i1",
				round: 1,
				splitGroupId: "gw#1",
				joinNodeId: "gw_join",
			});
			expect(decision.fire).toBe(false);
			expect(decision.arrived).toBe(1);
		});

		it("全部抵达时放行", async () => {
			const { executor } = createExecutor([
				[
					{ state: "waiting", nodeId: "gw_join" },
					{ state: "waiting", nodeId: "gw_join" },
				],
			]);
			const decision = await evaluateJoinGroup(executor, {
				instanceId: "i1",
				round: 1,
				splitGroupId: "gw#1",
				joinNodeId: "gw_join",
			});
			expect(decision).toEqual({ fire: true, arrived: 2, dead: 0 });
		});

		it("死路径不阻塞汇合并计入 dead", async () => {
			const { executor } = createExecutor([
				[
					{ state: "waiting", nodeId: "gw_join" },
					{ state: "consumed", nodeId: "end" },
				],
			]);
			const decision = await evaluateJoinGroup(executor, {
				instanceId: "i1",
				round: 1,
				splitGroupId: "gw#1",
				joinNodeId: "gw_join",
			});
			expect(decision).toEqual({ fire: true, arrived: 1, dead: 1 });
		});

		it("没有任何令牌抵达时不放行", async () => {
			const { executor } = createExecutor([
				[{ state: "cancelled", nodeId: "x" }],
			]);
			const decision = await evaluateJoinGroup(executor, {
				instanceId: "i1",
				round: 1,
				splitGroupId: "gw#1",
				joinNodeId: "gw_join",
			});
			expect(decision.fire).toBe(false);
		});
	});
});
