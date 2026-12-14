/**
 * 换取令牌端点失败频控测试：计数上限、窗口重置、并发累加与清零
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearNamespace } from "#/shared-services/cache";
import { tokenAttemptCache } from "../api-client.cache";
import {
	clearTokenFailures,
	isTokenAttemptLimited,
	recordTokenFailure,
} from "../api-client.ratelimit";

/** 窗口内允许的失败次数（与实现中的 MAX_FAILURES 一致，测试用它锁定边界语义） */
const MAX_FAILURES = 10;

beforeEach(async () => {
	await clearNamespace(tokenAttemptCache);
	vi.useRealTimers();
});

describe("isTokenAttemptLimited", () => {
	it("无失败记录时不超限", async () => {
		expect(await isTokenAttemptLimited("client-a:1.2.3.4")).toBe(false);
	});

	it("失败次数低于上限时不超限", async () => {
		const key = "client-b:1.2.3.4";
		for (let i = 0; i < MAX_FAILURES - 1; i++) {
			await recordTokenFailure(key);
		}

		expect(await isTokenAttemptLimited(key)).toBe(false);
	});

	it("失败次数达到上限即超限", async () => {
		const key = "client-c:1.2.3.4";
		for (let i = 0; i < MAX_FAILURES; i++) {
			await recordTokenFailure(key);
		}

		expect(await isTokenAttemptLimited(key)).toBe(true);
	});

	it("不同 key（client_id + IP）之间计数隔离", async () => {
		const limited = "client-d:1.2.3.4";
		for (let i = 0; i < MAX_FAILURES; i++) {
			await recordTokenFailure(limited);
		}

		expect(await isTokenAttemptLimited(limited)).toBe(true);
		// 同一 client 换 IP 不受影响，同一 IP 换 client 也不受影响
		expect(await isTokenAttemptLimited("client-d:5.6.7.8")).toBe(false);
		expect(await isTokenAttemptLimited("client-e:1.2.3.4")).toBe(false);
	});
});

describe("recordTokenFailure", () => {
	it("每次调用累加一", async () => {
		const key = "client-f:1.2.3.4";

		await recordTokenFailure(key);
		expect(await tokenAttemptCache.getItem(key)).toBe(1);

		await recordTokenFailure(key);
		expect(await tokenAttemptCache.getItem(key)).toBe(2);
	});

	it("并发调用不丢计数（读改写经同键串行）", async () => {
		const key = "client-g:1.2.3.4";

		await Promise.all(
			Array.from({ length: MAX_FAILURES }, () => recordTokenFailure(key)),
		);

		expect(await tokenAttemptCache.getItem(key)).toBe(MAX_FAILURES);
		expect(await isTokenAttemptLimited(key)).toBe(true);
	});

	it("窗口到点后计数归零、自然解锁", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const key = "client-h:1.2.3.4";
		for (let i = 0; i < MAX_FAILURES; i++) {
			await recordTokenFailure(key);
		}
		expect(await isTokenAttemptLimited(key)).toBe(true);

		await vi.advanceTimersByTimeAsync(61_000);

		expect(await tokenAttemptCache.getItem(key)).toBeNull();
		expect(await isTokenAttemptLimited(key)).toBe(false);
	});

	it("每次失败重置窗口，最后一次之后才计时", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const key = "client-i:1.2.3.4";

		await recordTokenFailure(key);
		await vi.advanceTimersByTimeAsync(30_000);
		await recordTokenFailure(key);
		// 距首次已 70 秒，但第二次写入重置了窗口，计数应仍保留
		await vi.advanceTimersByTimeAsync(40_000);

		expect(await tokenAttemptCache.getItem(key)).toBe(2);
	});
});

describe("clearTokenFailures", () => {
	it("成功后清零计数即解锁", async () => {
		const key = "client-j:1.2.3.4";
		for (let i = 0; i < MAX_FAILURES; i++) {
			await recordTokenFailure(key);
		}
		expect(await isTokenAttemptLimited(key)).toBe(true);

		await clearTokenFailures(key);

		expect(await isTokenAttemptLimited(key)).toBe(false);
		expect(await tokenAttemptCache.getItem(key)).toBeNull();
	});

	it("只清指定 key，其它 key 计数不受影响", async () => {
		const other = "client-k:5.6.7.8";
		for (let i = 0; i < MAX_FAILURES; i++) {
			await recordTokenFailure(other);
		}

		await clearTokenFailures("client-never-used:9.9.9.9");

		expect(await isTokenAttemptLimited(other)).toBe(true);
	});
});
