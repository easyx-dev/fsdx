/**
 * 测试用缓存替身：内存 KV，接口与生产侧实际用到的 unstorage 子集一致
 *
 * 生产代码只会调 getItem / setItem / hasItem / removeItem / getItems / setItems /
 * getKeys / clear；TTL 不在替身里模拟（过期边界由 shared-services/cache 的测试覆盖），
 * 用例需要播种或断言时用同步的 seed / peek / size。
 */
import { vi } from "vitest";

/** 测试缓存实例 */
export interface TestCache {
	getItem(key: string): Promise<unknown | null>;
	setItem(key: string, value: unknown, opts?: { ttl?: number }): Promise<void>;
	hasItem(key: string): Promise<boolean>;
	removeItem(key: string): Promise<void>;
	getItems(keys: string[]): Promise<{ key: string; value: unknown }[]>;
	setItems(items: { key: string; value: unknown }[]): Promise<void>;
	getKeys(): Promise<string[]>;
	clear(): Promise<void>;
	/** 用例内播种（同步，无需 await） */
	seed(key: string, value: unknown): void;
	/** 读出当前值（同步，便于直接断言） */
	peek(key: string): unknown;
	/** 当前条目数 */
	size(): number;
	/** 清空（同步，用于 beforeEach） */
	reset(): void;
}

/** 创建测试缓存：每次调用返回独立实例，避免用例间串状态 */
export function createTestCache(): TestCache {
	const store = new Map<string, unknown>();
	const cache: TestCache = {
		getItem: vi.fn(async (key: string) => store.get(key) ?? null),
		setItem: vi.fn(async (key: string, value: unknown) => {
			store.set(key, value);
		}),
		hasItem: vi.fn(async (key: string) => store.has(key)),
		removeItem: vi.fn(async (key: string) => {
			store.delete(key);
		}),
		getItems: vi.fn(async (keys: string[]) =>
			keys.map((key) => ({ key, value: store.get(key) ?? null })),
		),
		setItems: vi.fn(async (items: { key: string; value: unknown }[]) => {
			for (const item of items) store.set(item.key, item.value);
		}),
		getKeys: vi.fn(async () => [...store.keys()]),
		clear: vi.fn(async () => {
			store.clear();
		}),
		seed: (key, value) => {
			store.set(key, value);
		},
		peek: (key) => store.get(key),
		size: () => store.size,
		reset: () => {
			store.clear();
		},
	};
	return cache;
}
