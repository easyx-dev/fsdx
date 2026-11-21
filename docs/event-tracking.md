# 事件埋点系统

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`src/services/track/track.ts`（客户端 SDK）+ `src/services/track/`（服务端校验/缓冲/分析，含预置事件/属性常量）
> 引用关系：← 被 architecture-overview 引用、AGENTS「事件埋点」条目链接；→ 引用埋点代码单一事实来源
> 更新触发：埋点 SDK、服务端校验链、预置事件/属性、BatchWriter 参数变更时

## 架构概览

系统提供从**客户端采集 → 服务端校验 → 缓冲写入 → 查询分析**的完整埋点链路。

```
┌──────────────────────────────────────────────────────────────┐
│                        客户端 (Browser)                       │
│                                                              │
│  init() / track() / startRouteTracking()                      │
│       │                                                      │
│       ▼                                                      │
│  trackEventSFn()  ──── Server Function ────►                │
│                                                              │
├──────────────────────────────────────────────────────────────┤
│                        服务端                                 │
│                                                              │
│  trackEvent(input)                                           │
│       │                                                      │
│       ├─ 校验事件名 (trackEventMetaCache)                        │
│       ├─ 校验属性键 (trackPropertyMetaCache)                      │
│       └─ 校验属性值类型 (isValidPropertyValue)                 │
│              │                                               │
│              ▼                                               │
│  ┌─────────────────────┐                                     │
│  │   内存缓冲队列        │  上限 1000 条                        │
│  │   eventWriter (BatchWriter)      │                                     │
│  └────────┬────────────┘                                     │
│           │  5 秒 / 100 条 / SIGTERM                         │
│           ▼                                                  │
│  track_event 表 (PostgreSQL)                                       │
│       │                                                      │
│       ├── searchTrackEvents()      分页查询                        │
│       ├── getTrackAnalytics() 趋势/排行/维度/KPI              │
│       └── getTrackEventNames()     事件名列表                       │
└──────────────────────────────────────────────────────────────┘
```

---

## 客户端 SDK

位于 `src/services/track/track.ts`，核心 API：

### 初始化

```typescript
import { init, track } from '#/services/track/track'

// 初始化（自动采集 PageView 并生成 sessionId）
init({ autoPageView: true })

// 手动上报独立事件（事件名与属性键须已登记为预置，否则整条被丢弃）
track('FormSubmit', { form_name: 'newsletter' })
```

> `userId` 不由调用方传入：上报入口以服务端会话为准（见下文「身份以服务端会话为准」），SDK 也不再提供 `setUserId`。

### 自动采集

| 采集项 | 来源 | 说明 |
|--------|------|------|
| `sessionId` | `sessionStorage` | Base36 时间戳 + 随机数，跨 Tab 独立 |
| `url` | `window.location.href` | 当前完整 URL |
| `referer` | `document.referrer` | 来源页面 |
| `page_name` | `document.title` | 页面标题 |
| `$screen_size` | `window.screen` | 屏幕分辨率 `WxH` |
| PageView 事件 | 初始化 + pushState/popstate | SPA 路由导航自动采集 |

### 路由追踪

通过 `startRouteTracking()` 劫持 `history.pushState` 和 `popstate` 事件，在 SPA 导航时自动上报 `PageView`。注意 `replaceState` 不触发（非导航行为）。

### 分类原则与上报入口

`src/services/track/track.taxonomy.ts` 提供两个语义化入口，`src/services/track/track.constants.ts` 是事件名 / 属性键 / 交互目标 / 来源区域的单一来源（零依赖，两端可引）。

| 场景 | 入口 | 结果 |
|------|------|------|
| 点击但**不改变业务状态**（导航、卡片、分页、复制链接） | `trackClick({ target, source, label? })` | `Click` + `target`/`source`/`label` |
| **改变业务状态**的互动（关注、已读、启停、发送） | `trackInteract({ target, source, result, label? })` | `Interact` + `result` 必填 |
| 需要**独立统计口径**的动作（浏览、搜索、登录、注册） | 直接 `track("事件名", props)`，并登记预置事件 | 独立事件 |
| 服务端侧发生（无浏览器上下文） | `trackServerEvent({ ... })` | 独立事件 |

要点：
- 新增交互**先问「要不要独立统计口径」**——不需要就复用 `Click`/`Interact`，在 `TRACK_TARGETS` 里登记目标即可；否则事件表会按页面数量膨胀，分析时无法横向对比。
- `target` / `source` 取值必须在 `TRACK_TARGETS` / `TRACK_SOURCES` 中，禁止在调用处拼字符串——服务端只校验**属性键**是否已登记（键写错即丢弃整条事件），**属性值不做白名单校验**，`target` 拼错会原样入库、只能事后从数据里发现。
- `TRACK_EVENTS` / `TRACK_PROPERTIES` 的取值必须与 `PRESET_EVENTS` / `PRESET_PROPERTIES` 一致，由守门测试机械校验。
- `TRACK_TARGETS` **只登记已接入的目标**：模板内的接入点包括 Header 导航 / 登录入口 / 消息中心 / 语言切换 / 移动菜单开合与 Footer 导航（均走 `trackClick`，`source` 区分 header / mobileMenu / footer），以及消息中心的「标记已读」「全部已读」（走 `trackInteract`，`result` 记成功与失败）。

### 身份以服务端会话为准

`trackEventSFn` 公开无鉴权，若入参自带 `userId`，任何人都可把事件写到任意用户名下，而留存、漏斗等口径完全依赖它。因此入参 schema **不接收 `userId`**，服务端在入口用会话 Cookie 解析当前用户：有有效会话即以会话用户为准，未登录则计为匿名事件。客户端 SDK 相应地不提供 `setUserId`——调用方无处维护“上报时把 userId 塞进 payload”这类逻辑。

---

## 服务端 `trackEvent()` 校验链

```mermaid
flowchart TD
    Input(["trackEvent(input)"])
    CacheReady{"trackMetaCacheLoaded ?"}
    CacheReady -->|否| PushToBuffer1["pushToBuffer → 入缓冲"]
    CacheReady -->|是| CheckEvent{"事件名在<br/>trackEventMetaCache ?"}
    CheckEvent -->|否| Drop1["❌ 丢弃 + warn 日志<br/>'事件名不在预设中'"]
    CheckEvent -->|是| LoopProps["遍历 input.properties"]
    LoopProps --> CheckKey{"属性键在<br/>trackPropertyMetaCache ?"}
    CheckKey -->|否| Drop2["❌ 丢弃 + warn 日志<br/>'属性键不在预设中'"]
    CheckKey -->|是| IsSysProp{"$ 开头 ?"}
    IsSysProp -->|是| NextProp["跳过类型校验"]
    IsSysProp -->|否| CheckType{"值类型匹配<br/>trackPropertyMetaCache ?"}
    CheckType -->|否| Drop3["❌ 丢弃 + warn 日志<br/>'属性值类型校验失败'"]
    CheckType -->|是| NextProp
    NextProp --> MoreProps{"还有属性 ?"}
    MoreProps -->|是| LoopProps
    MoreProps -->|否| PushToBuffer2["pushToBuffer → 入缓冲<br/>满 100 条触发批量 flush"]
    PushToBuffer1 --> Buffer
    PushToBuffer2 --> Buffer
    Buffer["内存缓冲 eventWriter (BatchWriter)"]
```

### 属性值类型校验

支持 6 种数据类型，每种有独立的校验逻辑和安全限制：

| 类型 | 允许值 | 限制 |
|------|--------|------|
| `string` | string | 最大 10000 字符 |
| `number` | number (finite) | ±1e15 范围 |
| `boolean` | boolean | — |
| `date` | ISO 字符串 或 毫秒时间戳 | 不超过未来一年 |
| `array` | 基本类型元素数组 | 最多 100 项，禁止嵌套对象 |
| `object` | 纯对象（非数组/null） | 深度 ≤5，键数 ≤50，禁止 `__proto__`/`constructor`/`prototype` |

---

## 缓冲写入策略

```
写入入口: pushToBuffer(input)
    ├─ 缓冲未满 → 追加到 eventWriter (BatchWriter)
    ├─ 缓冲命中 BATCH_SIZE(100) → 立即 flushEventBuffer("batch")
    ├─ 缓冲命中 MAX_BUFFER_SIZE(1000) → 丢弃最旧条目 + warn 日志
    └─ 定时器 FLUSH_INTERVAL(5000ms) → 定时 flushEventBuffer("timer")

刷新过程: flushEventBuffer(source)
    ├─ 复制当前批次 [...eventBuffer]
    ├─ db.insert(event).values(batch) 批量 INSERT
    ├─ 成功后 eventBuffer.splice(0, batch.length) 移除已写入项
    └─ 失败后保留缓冲，记录 error 日志

强制刷新: flushTrackEvents() (进程退出时调用)
    ├─ 清除定时器
    └─ flushEventBuffer("shutdown")
```

---

## 单实例与数据一致性边界

- **缓冲丢失窗口**：埋点事件经 `BatchWriter` 内存缓冲，进程崩溃或异常退出会丢失未刷入数据库的至多 5 秒 / 100 条（缓冲满 1000 条时丢弃最旧条目）。
- **频控进程内**：`sessionRateCache`（`track_rate_limit`，会话频控 60 条/分）仅单实例部署有效；多实例时退化为每实例 60 条/分。
- **元数据缓存进程内**：`trackEventMetaCache` / `trackPropertyMetaCache` 为进程内缓存，管理端编辑元数据仅失效当前实例。
- **演进接缝**：`BatchWriter.insertFn` 为队列/持久化接缝，升级多实例时可将其替换为消息队列投递，业务调用方无需改动。
- 完整的单实例边界与扩容路径 → [部署运维](deployment-ops.md)。

---

## 预置元事件与元属性

### 预置元事件

| 事件名 | 标签 | 分类 |
|--------|------|------|
| `PageView` | 页面浏览 | 页面交互 |
| `FormSubmit` | 表单提交 | 用户行为 |
| `Login` | 用户登录 | 用户行为 |
| `Register` | 用户注册 | 用户行为 |
| `Logout` | 用户退出 | 用户行为 |
| `Click` | 点击交互 | 页面交互 |
| `Interact` | 状态变更互动 | 用户行为 |

> 自定义事件需先在管理端 `/admin/track/event-meta/` 注册，否则上报被丢弃（详见「预设管理」）。

**同一口径只允许一处上报**：`Register` 在注册落库成功后由服务端 `client-auth.server.ts` 发出（客户端注册页只发 `FormSubmit`）；页面与服务端各发一次会让该事件计数恒为实际的两倍，且事后无法从数据里区分。新增事件前先确认是否已有同口径上报点。

**名字守门**：`__tests__/track-guard.test.ts` 扫描 `app/src` 里所有上报点，断言用到的事件名 ⊆ `PRESET_EVENTS`、属性键 ⊆ `PRESET_PROPERTIES`，并指出首次出现的文件；同时校验 `TRACK_EVENTS`/`TRACK_PROPERTIES` 常量表与预置清单一致、`target`/`source` 取值为 snake_case 且唯一。未注册的名字/键会被服务端**丢弃整条事件**，靠肉眼查不出来，交给测试拦；局限是只能覆盖字面量（来自变量或展开的值看不见）。

**服务端上报需自己补维度**：服务端没有浏览器上下文，`$browser` / `$os` / `$device_type` / `referer` 不会自动带上，而事件分析的四张用户属性/来源卡片直接读这四个 key（`ANALYTICS_DIMENSION_KEYS`），缺失即整列落「未知」。`Register` 的做法是注册 SFn 从 `User-Agent` / `Referer` 请求头取值，再由 `utils/ua-parse.ts` 解析（与客户端 SDK 同一套口径）。

### 预置元属性

| 属性键 | 标签 | 类型 | 说明 |
|--------|------|------|------|
| `$ip` | IP 地址 | string | 服务端提取 |
| `$user_agent` | User Agent | string | — |
| `$browser` | 浏览器 | string | — |
| `$os` | 操作系统 | string | — |
| `$device_type` | 设备类型 | string | Desktop/Mobile/Tablet |
| `$screen_size` | 屏幕分辨率 | string | 客户端自动采集 |
| `$language` | 浏览器语言 | string | 客户端自动采集（navigator.language） |
| `page_name` | 页面名称 | string | 客户端自动采集 |
| `url` | 页面地址 | string | 客户端自动采集 |
| `referer` | 来源地址 | string | 客户端自动采集 |
| `form_name` | 表单名称 | string | 被提交的表单名称（如 clientLogin、clientRegister） |
| `target` | 交互目标 | string | `Click`/`Interact` 的具体动作（见 `TRACK_TARGETS`） |
| `source` | 来源区域 | string | 交互发生在页面哪一块（见 `TRACK_SOURCES`） |
| `label` | 细分标识 | string | 同一 target 下的细分项（如导航项名称） |
| `result` | 交互结果 | string | 互动的成功与否（success / failed） |

`$` 前缀属性为系统属性，校验时仅检查键是否存在，不做值类型校验（由服务端补齐）。

---

## 查询与分析

### 事件查询

`searchTrackEvents(query)` — 支持按事件名、用户 ID、会话 ID、关键词、日期范围筛选，分页返回 `EventQueryResult`。

### 事件分析

`getTrackAnalytics(query)` — 交互式分析工作台的服务端聚合，返回 `AnalyticsResult`：

查询参数：`startDate` / `endDate`（YYYY-MM-DD，按业务时区解析当天边界）、`granularity`（hour / day / week）、`eventNames`（多选事件对比）、`metric`（count 次数 / users 独立用户数）、`breakdown`（维度拆解属性 key，经元属性白名单校验防注入）、`compare`（none / previous 环比 / year 同比）。

| 字段 | 说明 |
|------|------|
| `timeSeries` | 按小时/天/周聚合的趋势序列（多事件或维度拆解时按 `series` 分组；周期对比时含 `compare` 标记并与当前窗口按桶对齐） |
| `eventRanking` | 事件明细排行（次数 / 用户数 / 占比） |
| `dimensionDistributions` | 用户属性与来源分布（设备类型 / 来源 / 操作系统 / 浏览器） |
| `topPages` | PageView 事件中 Top 20 页面 |
| `uniqueUsers` | 独立用户数（userId 优先，fallback sessionId） |
| `totalEvents` | 总事件数 |
| `deltas` | 周期对比变化率（环比/同比时存在） |

---

## 预设管理

管理端 `/admin/track/event-meta/` 和 `/admin/track/property-meta/` 页面支持：
- 查看预设事件/属性列表
- 新增自定义事件/属性
- 编辑事件/属性（`is_preset = true` 的不可删除）
- 操作后自动使缓存失效，下次访问重新加载

---

## 关键文件索引

| 文件 | 职责 |
|------|------|
| `src/services/track/track.ts` | 客户端埋点 SDK |
| `src/services/track/track.server.ts` | 服务层入口（barrel）：事件上报缓冲写入 + 统一导出 |
| `src/services/track/track.validate.ts` | 属性值类型校验、per-session 频控、服务端时间钳制（纯逻辑） |
| `src/services/track/track.meta.ts` | 元事件/元属性管理（预设、CRUD、`loadTrackMetaCache()`） |
| `src/services/track/track.analytics.ts` | 事件分析（`getTrackAnalytics`：趋势 / 排行 / 维度分布 / KPI 聚合） |
| `src/services/track/track.events.ts` | 事件查询（`searchTrackEvents` / `getTrackEventNames`） |
| `src/services/track/track.constants.ts` | 事件名 / 属性键 / 交互目标 / 来源区域常量（单一来源，零依赖） |
| `src/services/track/track.taxonomy.ts` | 上报入口：`trackClick` / `trackInteract`（分类原则落地） |
| `src/services/track/track.functions.ts` | Server Function 包装器 |
| `src/services/track/track.types.ts` | 类型定义 |
| `src/services/track/track.cache.ts` | trackEventMetaCache / trackPropertyMetaCache 缓存实例 |
| `src/db/schema/track.ts` | track_event / track_event_meta / track_property_meta 表 Schema |
| `src/routes/admin/_admin/track/query.tsx` | 事件查询页面 |
| `src/routes/admin/_admin/track/analytics/index.tsx` | 事件分析页面（交互式分析工作台） |
