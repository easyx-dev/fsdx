---
name: cache
description: >
  缓存使用指南（unstorage KV + 命名空间）。缓存实例只能在所属模块中操作，其他模块通过导出函数访问。
  涉及缓存读写、TTL、懒加载模式、新增命名空间、落盘驱动、缓存测试 mock 时触发。
---

# 缓存开发（unstorage KV）

## 快速索引

| 需求 | 跳转 |
|------|------|
| 了解命名空间与所有权 | → [命名空间所有权](#命名空间所有权) |
| 实现缓存读操作 | → [懒加载模式](#懒加载模式) |
| 新增命名空间 | → [新增命名空间](#新增命名空间) |
| 换落盘驱动 / 查失败 | → [落盘驱动](#落盘驱动) |
| 写测试 | → [测试写法](#测试写法) |
| 自查违规 | → [违规自查清单](#违规自查清单) |

## 命名空间所有权

缓存内核是 unstorage（`createStorage` + driver + mount + `prefixStorage`），宿主装配在 `src/shared-services/cache/`：

```ts
// src/services/<module>/<module>.cache.ts
import { CACHE_NAMESPACE, namespaceCache } from "#/shared-services/cache";

/** 缓存 TTL（秒） */
export const XXX_CACHE_TTL = 300;

export const xxxCache = namespaceCache<CachedXxx>(CACHE_NAMESPACE.xxx);
```

写入：`await xxxCache.setItem(key, value, { ttl: XXX_CACHE_TTL })`；读取：`const v = await xxxCache.getItem(key)`（未命中为 `null`）；失效：`await clearNamespace(xxxCache)`（**不要用 `clear()`**，见下）。

命名空间与实例一一对应，且**只能在唯一一个服务端模块中直接操作**（清单以 `CACHE_NAMESPACE` 与各 `*.cache.ts` 为准）：

| 命名空间 | 实例文件 | 归属模块 | TTL(秒) | 落盘 |
|----------|----------|----------|---------|------|
| `config` / `config-translation` | `config.cache.ts` | `shared-services/config` | 无 | config ✓ |
| `dict` | `dict.cache.ts` | `shared-services/dict` | 无 | ✓ |
| `i18n-ui` | `i18n.ui.cache.ts` | `shared-services/i18n` | 无 | ✗ |
| `track-event-meta` / `track-property-meta` | `track.cache.ts` | `services/track` | 无 | ✓ |
| `admin-user` / `client-user` | 各自 `*-user.cache.ts` | `services/admin-auth` / `client-auth` | 300 | ✗ |
| `client-org` / `client-dept` | 各自 `.cache.ts` | `services/client-org` / `client-dept` | 300 | ✗ |
| `form-scope` | `form-permission.cache.ts` | `services/form-engine` | 60（兜底） | ✗ |
| `api-client-token-attempt` / `api-client-last-used` | `api-client.cache.ts` | `services/api-client` | 60 | ✗ |
| `dashboard-*`（4 个） | `dashboard.cache.ts` | `services/dashboard` | 60 / 300 | ✗ |
| `system-metric-*`（3 个） | `system-metric.cache.ts` | `services/system-metric` | 300 / 60 / 无 | ✗ |
| `external-policy` | `external-call.cache.ts` | `shared-services/external-observability` | 300 | ✗ |
| `ratelimit-*`（4 个） | 模块内 `namespaceCache` | `services/track` / `services/captcha` / `services/api-client` | 按窗口 | ✗ |

> 新增/删除命名空间须同步 `src/shared-services/cache/cache.namespaces.ts` 与 [docs/cache-system.md](../../../docs/cache-system.md)。

## 核心规则

1. **业务代码只经 `namespaceCache(ns)` 访问**；禁止直接 import `unstorage`（驱动与挂载只在 `shared-services/cache` 装配）
2. 实例只在所属模块直接操作，其他模块通过该模块导出的函数访问
3. **TTL 单位是秒**，在写入点传 `{ ttl }`；无 TTL 的元数据缓存靠写路径显式失效
4. 读缓存的函数必须实现**懒加载模式**（`getItem` 返回 `null` → 查库 → `setItem` → 返回）
5. **清空命名空间用 `clearNamespace(instance)`**：unstorage 的 `clear(base)` 只清「挂在 base 之下的子挂载」，记忆驱动还忽略 base，直接 `clear()` 会失效或不生效
6. JSON 往返：缓存值经 `JSON.stringify` / `destr`，**Date 会变成 ISO 字符串**——需要 Date 的 DTO 在写入时 `.toISOString()`、读取时 `new Date()`

## 懒加载模式

```ts
export async function getXxx(key: string): Promise<Xxx> {
	let cached = await xxxCache.getItem("all");
	if (!cached) {
		cached = await loadXxxCache();      // 查库并 setItem 回填
	}
	return cached.find((item) => item.key === key) ?? defaultXxx;
}
```

已符合此模式的示例：`shared-services/config/config.server.ts` 的 `getConfig`、`shared-services/dict/dict.server.ts` 的 `getAllDictOptions`（`ensureCache` + 批量 `getItems`）、`shared-services/i18n/i18n.ui.server.ts` 的 `getUITranslations`。

## 新增命名空间

1. 在 `src/shared-services/cache/cache.namespaces.ts` 的 `CACHE_NAMESPACE` 增加常量；无 TTL 且启动全量重载的，同时加入 `DURABLE_NAMESPACES`
2. 在所属服务端模块目录新建 `<module>.cache.ts`：`namespaceCache<T>(CACHE_NAMESPACE.xxx)` + 导出秒级 TTL 常量 + 条目类型
3. 在所属模块实现 `load*Cache()`（写库 → `setItem`）与对外读函数（懒加载）
4. 高频元数据在 `src/bootstrap.ts` 预热；写路径变更时用 `clearNamespace(instance)` 失效
5. 其他模块经该模块导出函数访问，禁止跨模块 import 实例

## 落盘驱动

- 默认 `CACHE_DRIVER=memory`（进程内，重启清空）
- `CACHE_DRIVER=fs` 时把 `DURABLE_NAMESPACES` 挂到 `{CACHE_DIR}`（默认 `{STORAGE_DIR}/cache`）；**准入判据：无 TTL 且启动时全量重载**（fs 驱动不支持 TTL，落盘数据会陈旧）
- 优雅关闭调 `disposeCacheStorage()`；测试重置用 `resetCacheStorage()`

## 测试写法

**优先用真实存储**：内存驱动足够快，`beforeEach` 里 `await clearNamespace(xxxCache)` 重置即可。

需要 mock 缓存模块时，用 `#/test-utils/cache-mock` 的内存替身（与生产用到的接口一致）：

```ts
vi.mock("#/services/x/x.cache", async () => {
	const { createTestCache } = await import("#/test-utils/cache-mock");
	return { X_CACHE_TTL: 300, xxxCache: createTestCache() };
});

import type { TestCache } from "#/test-utils/cache-mock";
import { xxxCache as xxxCacheMock } from "#/services/x/x.cache";

const xxxCache = xxxCacheMock as unknown as TestCache;

beforeEach(() => xxxCache.reset());       // 替身的同步重置
xxxCache.seed("key", value);              // 同步播种
expect(xxxCache.peek("key")).toEqual(...) // 同步断言
```

三点注意：
- mock 工厂必须把生产代码用到的常量（如 `CONFIG_ALL_KEY`、`CLIENT_USER_CACHE_TTL`）一起导出，否则运行时报「No export is defined on the mock」
- 替身的读改写接口是 async，断言缓存内容用 `peek` / `size`，不要断言 `getItem` 的返回值
- 缓存命中读到的是 JSON 复制对象：`expect(...).toEqual(...)`，不要用 `toBe` 比较对象身份

## 违规自查清单

1. 是否在 `shared-services/cache` 之外直接 import 了 `unstorage`？
2. 是否在非所属模块中直接 import 了缓存实例？
3. 读缓存函数是否有 `null` → 查库 → 写缓存 → 返回的完整后备流程？
4. TTL 是否用秒、写在写入点？无 TTL 命名空间是否在写路径显式失效？
5. 清空是否用了 `clearNamespace(instance)` 而不是 `instance.clear()`？
6. 含 Date 的 DTO 是否做了 ISO 字符串 ↔ Date 转换？
7. 测试是否用了 `#/test-utils/cache-mock` 或 `clearNamespace` 重置？
