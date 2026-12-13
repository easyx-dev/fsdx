/**
 * 缓存存储单例：unstorage 实例与驱动装配（服务端专属，读 env）
 *
 * 实例挂 globalThis：Nitro 入口（bootstrap / 定时任务）与 SSR 渲染器分别打包本模块，
 * 模块级单例会分裂（入口写入、SSR 读不到），故进程内只保留一份（与 metrics 注册表同解法）。
 *
 * 驱动：默认内存；`CACHE_DRIVER=fs` 时把 DURABLE_NAMESPACES 挂到 `{CACHE_DIR}` 落盘，
 * 其余命名空间（带 TTL 或懒加载）仍走内存——fs 驱动不支持 TTL，且落盘数据会陈旧。
 */
import { join, resolve } from "node:path";
import { createStorage, type Storage } from "unstorage";
import fsDriver from "unstorage/drivers/fs";
import memoryDriver from "unstorage/drivers/memory";
import { DURABLE_NAMESPACES } from "./cache.namespaces";

/** 跨 bundle 共享的 globalThis 键 */
const STORAGE_KEY = "__APP_CACHE_STORAGE__";
const MOUNT_FLAG_KEY = "__APP_CACHE_MOUNTS__";

/** 缓存键根前缀：所有命名空间都挂在 `cache:` 之下 */
export const CACHE_KEY_PREFIX = "cache:";

/** 缓存全局槽位 */
type CacheGlobal = typeof globalThis & {
	[STORAGE_KEY]?: Storage;
	[MOUNT_FLAG_KEY]?: true;
};

/** 落盘目录：默认与日志、上传文件同根，单独分 cache/ 子目录 */
function resolveCacheDir(): string {
	return (
		process.env.CACHE_DIR || resolve(process.env.STORAGE_DIR || ".tmp", "cache")
	);
}

/** 挂载可落盘命名空间；挂载标记同样入 globalThis，避免双 bundle 重复 mount 抛错 */
function applyMounts(storage: Storage): void {
	const global = globalThis as CacheGlobal;
	if (global[MOUNT_FLAG_KEY]) return;
	global[MOUNT_FLAG_KEY] = true;
	if (process.env.CACHE_DRIVER !== "fs") return;

	const baseDir = resolveCacheDir();
	for (const namespace of DURABLE_NAMESPACES) {
		storage.mount(
			`${CACHE_KEY_PREFIX}${namespace}`,
			fsDriver({ base: join(baseDir, namespace) }),
		);
	}
}

/** 获取缓存存储（进程级单例） */
export function getCacheStorage(): Storage {
	const global = globalThis as CacheGlobal;
	global[STORAGE_KEY] ??= createStorage({ driver: memoryDriver() });
	applyMounts(global[STORAGE_KEY]!);
	return global[STORAGE_KEY]!;
}

/** 释放缓存存储：优雅关闭用（丢弃实例与挂载标记，释放驱动持有的资源） */
export async function disposeCacheStorage(): Promise<void> {
	const global = globalThis as CacheGlobal;
	const storage = global[STORAGE_KEY];
	if (!storage) return;
	await storage.dispose();
	delete global[STORAGE_KEY];
	delete global[MOUNT_FLAG_KEY];
}

/**
 * 清空全部命名空间：测试用（保留实例与挂载，故各实例文件在 import 期取得的视图仍然有效）
 */
export async function resetCacheStorage(): Promise<void> {
	await getCacheStorage().clear();
}
