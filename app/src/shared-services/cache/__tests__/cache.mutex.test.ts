/**
 * 缓存读改写串行队列测试：同键串行、异键并行、异常不污染后续任务
 */
import { describe, expect, it, vi } from "vitest";
import { runExclusive } from "#/shared-services/cache";

/** 可外部触发的延迟任务：返回 task 与其释放函数 */
function deferredTask<T>(label: string, log: string[], result: T) {
	let release!: () => void;
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	return {
		release,
		run: async (): Promise<T> => {
			log.push(`start:${label}`);
			await gate;
			log.push(`end:${label}`);
			return result;
		},
	};
}

describe("runExclusive", () => {
	it("返回本次任务的结果", async () => {
		await expect(runExclusive("k-return", async () => 42)).resolves.toBe(42);
	});

	it("同一 key 上任务严格串行，后一个等前一个结束", async () => {
		const log: string[] = [];
		const first = deferredTask("a", log, "A");
		const second = deferredTask("b", log, "B");

		const p1 = runExclusive("k-serial", first.run);
		const p2 = runExclusive("k-serial", second.run);

		// 前一个尚未释放，第二个必须还没有开始
		await Promise.resolve();
		expect(log).toEqual(["start:a"]);

		first.release();
		await expect(p1).resolves.toBe("A");
		// 第二个此时才被调度，仍被自己的 gate 挡住
		await vi.waitFor(() => expect(log).toContain("start:b"));
		expect(log).toEqual(["start:a", "end:a", "start:b"]);

		second.release();
		await expect(p2).resolves.toBe("B");
		expect(log).toEqual(["start:a", "end:a", "start:b", "end:b"]);
	});

	it("不同 key 之间并行执行，互不等待", async () => {
		const log: string[] = [];
		const a = deferredTask("a", log, "A");
		const b = deferredTask("b", log, "B");

		const p1 = runExclusive("k-parallel-1", a.run);
		const p2 = runExclusive("k-parallel-2", b.run);

		// 两者都已进入任务体，说明没有互相排队
		await vi.waitFor(() => expect(log).toEqual(["start:a", "start:b"]));

		a.release();
		b.release();
		await expect(Promise.all([p1, p2])).resolves.toEqual(["A", "B"]);
	});

	it("前一个任务抛出异常不影响后续任务执行，且异常交给本次调用方", async () => {
		const order: string[] = [];

		const failing = runExclusive("k-error", async () => {
			order.push("first");
			throw new Error("读改写失败");
		});
		await expect(failing).rejects.toThrow("读改写失败");

		const next = runExclusive("k-error", async () => {
			order.push("second");
			return "ok";
		});
		await expect(next).resolves.toBe("ok");
		expect(order).toEqual(["first", "second"]);
	});

	it("异常不会被后续等待者收到（不泄漏 rejection）", async () => {
		await expect(
			runExclusive("k-leak", async () => {
				throw new Error("boom");
			}),
		).rejects.toThrow("boom");

		// 若尾指针保留 rejection，这里会以 "boom" 拒绝
		await expect(runExclusive("k-leak", async () => "next")).resolves.toBe(
			"next",
		);
	});

	it("队列结束后回收，同 key 再次调用仍可正常串行", async () => {
		const order: string[] = [];
		await runExclusive("k-recycle", async () => {
			order.push("1");
		});
		await runExclusive("k-recycle", async () => {
			order.push("2");
		});
		expect(order).toEqual(["1", "2"]);
	});

	it("并发对同一 key 累加时不会互相覆盖", async () => {
		// 复刻限流计数的读-改-写：非串行执行时后一次读会覆盖前一次的加值
		let counter = 0;
		const increment = () =>
			runExclusive("k-counter", async () => {
				const current = counter;
				await new Promise((resolve) => setTimeout(resolve, 1));
				counter = current + 1;
				return counter;
			});

		await Promise.all(Array.from({ length: 10 }, increment));
		expect(counter).toBe(10);
	});
});
