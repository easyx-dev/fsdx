/**
 * 进程内按 key 串行的读改写队列
 *
 * KV 没有原子自增（getItem/setItem 两次往返之间会插入其它请求），并发的「读-改-写」
 * 会互相覆盖计数。限流计数属安全语义，必须在同一 key 上串行执行；多实例部署时
 * 应换 Redis 驱动并用 INCR/EXPIRE，届时本队列自然失效。
 *
 * 队列只在任务进行期间存在，结束后立即回收，不保留额外状态。
 */
const tails = new Map<string, Promise<void>>();

/** 在同一 key 上串行执行任务，返回本次任务的结果 */
export function runExclusive<T>(
	key: string,
	task: () => Promise<T>,
): Promise<T> {
	const previous = tails.get(key) ?? Promise.resolve();
	const run = previous.then(task, task);
	// 队列只关心「前一个是否结束」，故吞掉结果与异常，避免 rejection 泄漏给后续等待者
	const tail = run.then(
		() => undefined,
		() => undefined,
	);
	tails.set(key, tail);
	void tail.then(() => {
		if (tails.get(key) === tail) tails.delete(key);
	});
	return run;
}
