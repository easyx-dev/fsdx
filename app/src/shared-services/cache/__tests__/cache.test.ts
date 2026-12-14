/**
 * 缓存宿主装配测试：进程级单例、命名空间隔离、秒级 TTL 与落盘驱动
 */
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CACHE_NAMESPACE,
	disposeCacheStorage,
	getCacheStorage,
	namespaceCache,
	resetCacheStorage,
} from "#/shared-services/cache";

/** 清理环境变量与实例，避免用例间串驱动 */
async function cleanupStorage(): Promise<void> {
	await disposeCacheStorage();
	delete process.env.CACHE_DRIVER;
	delete process.env.CACHE_DIR;
}

describe("缓存宿主装配", () => {
	beforeEach(async () => {
		await cleanupStorage();
	});

	afterEach(async () => {
		await cleanupStorage();
		vi.useRealTimers();
	});

	it("模块重载后复用同一存储实例（跨 bundle 一致）", async () => {
		expect(getCacheStorage()).toBe(getCacheStorage());

		// 模拟 Nitro 入口与 SSR bundle 分别打包同一模块
		vi.resetModules();
		const reloaded = await import("#/shared-services/cache");
		expect(reloaded.getCacheStorage()).toBe(getCacheStorage());
	});

	it("命名空间之间同键互不可见", async () => {
		await namespaceCache<number>(CACHE_NAMESPACE.config).setItem("all", 1);

		expect(
			await namespaceCache<number>(CACHE_NAMESPACE.config).getItem("all"),
		).toBe(1);
		expect(
			await namespaceCache<number>(CACHE_NAMESPACE.dict).getItem("all"),
		).toBeNull();
	});

	it("写入时传入的秒级 TTL 到点即失效", async () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		const cache = namespaceCache<number>(CACHE_NAMESPACE.adminUser);

		await cache.setItem("u-1", 7, { ttl: 60 });
		expect(await cache.getItem("u-1")).toBe(7);

		await vi.advanceTimersByTimeAsync(61_000);
		expect(await cache.getItem("u-1")).toBeNull();
	});

	it("CACHE_DRIVER=fs 时落盘命名空间写到磁盘，非落盘命名空间仍走内存", async () => {
		const dir = await mkdtemp(join(tmpdir(), "fsdx-cache-"));
		process.env.CACHE_DRIVER = "fs";
		process.env.CACHE_DIR = dir;
		try {
			await namespaceCache<{ id: string }>(CACHE_NAMESPACE.config).setItem(
				"all",
				{
					id: "c-1",
				},
			);
			await namespaceCache<number>(CACHE_NAMESPACE.adminUser).setItem("u-1", 1);

			// fs 驱动把键里的 `:` 换成路径分隔符，值以 JSON 文本落盘
			const persisted = await readFile(join(dir, "config", "all"), "utf8");
			expect(JSON.parse(persisted)).toEqual({ id: "c-1" });

			// 非 durable 命名空间不落盘
			await expect(
				readFile(join(dir, "admin-user", "u-1"), "utf8"),
			).rejects.toThrow();
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});

	it("落盘数据在重建实例后仍可读取", async () => {
		const dir = await mkdtemp(join(tmpdir(), "fsdx-cache-"));
		process.env.CACHE_DRIVER = "fs";
		process.env.CACHE_DIR = dir;
		try {
			await namespaceCache<{ id: string }>(CACHE_NAMESPACE.dict).setItem(
				"user_status",
				{ id: "d-1" },
			);

			// 丢弃实例（模拟进程重启）
			await disposeCacheStorage();

			expect(
				await namespaceCache<{ id: string }>(CACHE_NAMESPACE.dict).getItem(
					"user_status",
				),
			).toEqual({ id: "d-1" });
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});

describe("resetCacheStorage", () => {
	beforeEach(async () => {
		await cleanupStorage();
	});

	afterEach(async () => {
		await cleanupStorage();
	});

	it("清空全部命名空间的数据", async () => {
		const config = namespaceCache<number>(CACHE_NAMESPACE.config);
		const dict = namespaceCache<number>(CACHE_NAMESPACE.dict);
		await config.setItem("all", 1);
		await dict.setItem("user_status", 2);

		await resetCacheStorage();

		expect(await config.getItem("all")).toBeNull();
		expect(await dict.getItem("user_status")).toBeNull();
	});

	it("保留实例与命名空间视图，清空后可继续读写", async () => {
		const storage = getCacheStorage();
		const config = namespaceCache<number>(CACHE_NAMESPACE.config);
		await config.setItem("all", 1);

		await resetCacheStorage();

		// 视图仍在同一实例上，写入即时可见（各模块 import 期取得的视图仍有效）
		expect(getCacheStorage()).toBe(storage);
		await config.setItem("all", 9);
		expect(await config.getItem("all")).toBe(9);
	});

	it("空缓存上调用不抛异常", async () => {
		await expect(resetCacheStorage()).resolves.toBeUndefined();
	});
});
