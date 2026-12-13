# 缓存体系

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`src/shared-services/cache/`（宿主装配 + 命名空间注册表）+ 各 `*.cache.ts`（实例与条目类型）
> 引用关系：← 被 architecture-overview 引用、AGENTS「缓存（KV）约定」章节链接；→ 引用缓存命名空间代码单一事实来源
> 更新触发：新增/调整命名空间、驱动或挂载策略、缓存失效/懒加载方式变更时

## 概述

缓存内核是 **unstorage**（Nitro KV 的实现内核）：一套代码只面对 `Storage` 接口，底层存什么由 driver 决定，挂到哪里由 mount 决定，命名空间由键前缀区分。默认使用进程内存驱动，重启即清空；`CACHE_DRIVER=fs` 时可把「无 TTL 且启动全量重载」的元数据命名空间挂到磁盘。

之所以不直接用 `nitro/kv`：`useKV` 来自虚拟模块 `#nitro/virtual/kv`，由 Nitro 构建期注入，`vite dev` 与 vitest 解析不了；宿主装配因此落在 `src/shared-services/cache/`。

## 三层结构

```
unstorage（app 直接依赖）
  createStorage / prefixStorage / drivers/{memory,fs}

src/shared-services/cache/      宿主装配（读 env、挂 globalThis 单例）
  ├─ cache.namespaces.ts        命名空间注册表（含可落盘清单）
  ├─ cache.storage.server.ts    存储单例 + 驱动装配 + dispose/reset
  ├─ cache.mutex.ts             按 key 串行的读改写队列（限流计数用）
  └─ index.ts                   namespaceCache / clearNamespace / 常量导出

src/services/<module>/<module>.cache.ts   命名空间实例（唯一归属）
  export const xxxCache = namespaceCache<CachedXxx>(CACHE_NAMESPACE.xxx)
  export const XXX_CACHE_TTL = 300        // 秒，写入点显式传
```

| 能力 | 说明 |
|------|------|
| `getCacheStorage()` | 进程级单例，挂 `globalThis.__APP_CACHE_STORAGE__`：Nitro 入口（bootstrap / 定时任务）与 SSR 渲染器分别打包本模块，模块级单例会分裂，故进程内只保留一份 |
| `namespaceCache<T>(ns)` | `prefixStorage(storage, "cache:<ns>")`：键在命名空间内唯一，跨命名空间互不可见 |
| `clearNamespace(cache)` | 逐键删除清空一个命名空间。**不能直接用 `storage.clear()`**：unstorage 的 `clear(base)` 只清挂在 base 之下的子挂载，根驱动里以 base 为前缀的键不会被清（记忆驱动还完全忽略 base 参数） |
| `runExclusive(key, task)` | 进程内按 key 串行的读改写队列；KV 没有原子自增，限流计数必须串行，多实例需换 Redis 的 INCR/EXPIRE |

## 读写约定

- 读：`await xxxCache.getItem(key)`，未命中为 `null`；批量用 `getItems(await getKeys())`
- 写：`await xxxCache.setItem(key, value, { ttl: 秒 })`，**TTL 单位是秒**；无 TTL 的元数据缓存由写路径显式失效
- 失效：单条 `removeItem`；整命名空间 `clearNamespace(instance)`
- **JSON 往返**：unstorage 核心写入前 `JSON.stringify`、读取时 `destr`，故缓存值是快照而非对象引用；`Date` 会变成 ISO 字符串——需要 Date 的 DTO 在写入时 `.toISOString()`、读取时 `new Date()`（`client-org` / `client-dept` 即如此）

## 命名空间清单

> 清单以 `src/shared-services/cache/cache.namespaces.ts` 与各 `*.cache.ts` 为准，此处只描述分组与语义。

| 分组 | 命名空间 | TTL(秒) | 落盘 |
|------|----------|---------|------|
| 配置 / 字典 / 翻译 | `config`、`config-translation`、`dict`、`i18n-ui` | 无 | config / dict ✓ |
| 埋点元数据 | `track-event-meta`、`track-property-meta` | 无 | ✓ |
| 鉴权档案 | `admin-user`、`client-user` | 300 | ✗ |
| 组织结构 | `client-org`、`client-dept` | 300 | ✗ |
| 表单数据权限 | `form-scope` | 60（兜底） | ✗ |
| 开放 API 接入 | `api-client-token-attempt`、`api-client-last-used` | 60 | ✗ |
| 仪表盘 | `dashboard-traffic` / `-resource-trend` / `-risk-ops` / `-error-summary` | 60 / 300 | ✗ |
| 系统监控 | `system-metric-storage` / `-db` / `-latest` | 300 / 60 / 无 | ✗ |
| 外部调用策略 | `external-policy` | 300 | ✗ |
| 限流计数 | `ratelimit-track` / `-image` / `-send` / `-verify` | 按窗口 | ✗ |

**所有权**：每个命名空间只能由唯一一个服务端模块直接操作（实例定义在对应 `*.cache.ts`），其他模块通过该模块导出的读函数访问。

## 生命周期

### 启动

```mermaid
sequenceDiagram
    participant B as bootstrap.ts
    participant C as shared-services/cache
    participant P as 预置数据
    participant DB as PostgreSQL

    B->>C: 首次 getCacheStorage()（读 CACHE_DRIVER）
    C->>C: 创建 unstorage 实例（memory 驱动）
    opt CACHE_DRIVER=fs
        C->>C: 把 DURABLE_NAMESPACES mount 到 {CACHE_DIR}/{ns}
    end
    B->>P: ensurePresetDicts / ensurePresetConfigs / ...
    P->>DB: 插入缺失预置项
    B->>C: loadConfigCache() / loadDictCache()（全量重载覆盖落盘数据）
    B->>C: loadTrackMetaCache()（fire-and-forget）
```

- config / dict / track 元数据在启动时全量重载（同时刷新落盘副本）
- UI 翻译、用户、组织/部门、仪表盘、监控等命名空间在首次访问时懒加载回填

### 运行

```
管理端 / 门户写操作
    ↓
Server Function → 服务层落库
    ↓
失效所属命名空间（removeItem / clearNamespace）或全量重载（load*Cache）
    ↓
下次读取命中新数据（带 TTL 的命名空间另有到期兜底）
```

### 关闭

`gracefulShutdown` 调用 `disposeCacheStorage()`（释放驱动资源；内存数据随进程退出丢弃）。

## 落盘驱动（`CACHE_DRIVER=fs`）

- 目的：进程重启后元数据缓存不必再从库全量读出（冷启动更快），并在库短时不可用时仍可读
- 准入判据：**无 TTL 且启动时全量重载**（`DURABLE_NAMESPACES`）。fs 驱动不支持 TTL，落盘一份带 TTL 的数据会在重启后变成永不过期的脏数据；懒加载命名空间同理会在版本升级后读到旧文案
- 目录：`CACHE_DIR`，默认 `{STORAGE_DIR}/cache`；键里的 `:` 落盘时映射为路径分隔符，值以 JSON 文本保存
- 安全性：`config` 命名空间含配置明文与敏感项密文，落盘位置与日志、上传文件同根（`STORAGE_DIR`），与数据库同等的暴露面，备份按机密对待

## 单实例与一致性边界

- 所有命名空间默认在进程内存，失效只作用于当前实例：多实例部署时实例间会短暂不一致（带 TTL 的命名空间有到期兜底，无 TTL 的元数据命名空间不会自行收敛）
- 驱动接缝已就位：实现一个 `Driver`（Redis / 分布式 KV）并在 `cache.storage.server.ts` 里 mount 即可替换后端，业务代码零改动；多实例还需把 `runExclusive` 的读改写换成 Redis 的 INCR/EXPIRE
- 完整的单实例假设、崩溃丢数据窗口与扩容路径 → [部署运维](deployment-ops.md)

## 关键文件索引

| 文件 | 职责 |
|------|------|
| `src/shared-services/cache/cache.namespaces.ts` | 命名空间常量与可落盘清单 |
| `src/shared-services/cache/cache.storage.server.ts` | 存储单例、驱动装配、dispose/reset |
| `src/shared-services/cache/cache.mutex.ts` | 限流计数的串行读改写队列 |
| `src/shared-services/cache/index.ts` | `namespaceCache` / `clearNamespace` 等导出 |
| `src/services/<module>/<module>.cache.ts` | 命名空间实例与条目类型（唯一归属） |
| `src/test-utils/cache-mock.ts` | 测试用内存替身（`createTestCache`） |
| `src/shared-services/cache/__tests__/cache.test.ts` | 单例、命名空间隔离、TTL、fs 落盘测试 |
