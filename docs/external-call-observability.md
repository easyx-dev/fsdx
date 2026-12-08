# 外部调用可观测服务

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`app/src/shared-services/external-observability/`（采集 / 落库 / 指标 / 重试引擎）、`app/src/services/external-call/`（查询 / 统计 / 档案 / 重试编排）、`app/src/db/schema/external-call.ts`（四张表）
> 引用关系：← 被 AGENTS「其他基础设施」与 `push-system` 引用；→ 引用 `metrics`（指标）、`logger`（日志）、`request-context`（链路与操作者）、`scheduler`（重试与清理任务）、`notify`（失败告警）、`@fsdx/lib`（`cache` / `batch-writer`）
> 更新触发：表结构、采集入口契约、错误归因与可重试集、退避算法、指标清单、权限码变更时

## 1. 定位与边界

全站**唯一的出站调用记录与重试基础设施**。任何模块调外部系统（HTTP 接口 / 第三方 SDK / AI 厂商 / 邮件短信 / 群机器人）都从这一条路径出去，从而自动获得：过程留痕、链路还原、单步重试、指标与告警、管理端可视化。

它替换掉此前只有「pino 日志 + 两个 Prometheus 指标」的 `logExternalRequest`：那种形态下成功日志在默认 `LOG_LEVEL=info` 被过滤，等于**成功调用不可查**，也没有「哪一步失败、失败几次、谁重试的」这类排障必需信息。

刻意不做的事：

| 不做 | 原因 | 升级触发 |
|---|---|---|
| 通用 Webhook 业务模块 | 与观测服务无依赖关系，属独立产品需求；本模块只负责记录与重试 | 出现第三方集成订阅的真实需求，届时按 §10 范式接入 |
| OpenTelemetry SDK / OTLP 导出 | 无 OTel 基建；但 ID 与 W3C Trace Context 对齐（§3 DR-4），将来导出无需改表 | 接入 APM |
| 编排 DSL（分支 / 循环 / 可视化 workflow） | `startTrace` + 顺序调用已覆盖业务侧编排需求 | 出现跨系统可视化编排 |
| 索引重放不分幂等性 | 非幂等重放有副作用风险，必须由业务声明 `replay.mode` | 不升级（安全约束） |
| 观测层熔断拦截（fail-fast 短路业务调用） | 观测层不得改变业务行为——静默拦截会让业务方以为调用成功 | 上游雪崩，或我方重试占比 > 10% 流量 |
| client-side retry budget（gRPC `retryThrottling` 式） | 单实例 + 外部调用为业务动作级，重试绝对量低 | 同上 |
| 调用记录按月分区 | 单表 + 90 天清理在业务动作级调用量下足够 | 日均 > 10 万行 |
| 按外部系统采样率 | 全量落库是明确决策（排障优先）；采样属容量优化 | 体量失控时给 `external_target` 加 `sample_rate` |

## 2. 概念模型

```mermaid
flowchart LR
  T["Target 外部系统档案<br/>code → 超时 / 重试 / 采集 / 告警"] -.->|按 system 解析策略| C
  TR["Trace 调用链<br/>一次业务动作"] -->|1:N| C["Call 调用记录<br/>链内一步"]
  C -->|1:N| A["Attempt 尝试<br/>每次实际发出"]
  R["Replay 重放器<br/>system → 业务函数"] -.->|手动 / 自动重试| C
```

| 概念 | 存储 | 定义 | 基数 |
|---|---|---|---|
| **Target 外部系统** | `external_target` | 一个外部集成的策略档案：超时、最大尝试、可重试归因、采集级别、告警与静默 | 十几行，管理员维护 |
| **Trace 调用链** | `external_trace` | 一次业务动作内的全部外部调用，带 `source`（来源模块）与 `source_ref`（业务引用） | 每业务触发一行 |
| **Call 调用记录** | `external_call` | 链内一个逻辑步骤，有独立状态机与重试资格 | 每链 N 行 |
| **Attempt 尝试** | `external_call_attempt` | 每次真正发出的调用（含手动重试），记录谁点的、耗时、状态码、错误 | 每步骤 1~N 行 |
| **Replay 重放器** | 进程内注册表 | `system → replay(ctx)`，供业务语义重试 | 随 bootstrap 注册 |

三层 ID 的用途分工：`traceId` 串一次业务动作、`callId` 定位可重试单元、`requestId` 关联原始 HTTP 请求（ALS 注入），三者都在管理端可查、可筛选。

## 3. 数据模型

`app/src/db/schema/external-call.ts`，四张表。列名全 snake_case（多词列显式指定），时间列 `timestamptz`，jsonb 一律 `.$type<>()`。日志性质表**无软删除**，按保留期硬删（与 `push_delivery` 同口径）。

### 3.1 `external_target`

| 字段 | 类型 | 说明 |
|---|---|---|
| `code` | varchar(100) | 稳定标识，调用方以 `system` 传入；仅未删除行唯一 |
| `name` / `description` | varchar / text | 展示与备注 |
| `kind` | varchar(20) | `http` / `webhook` / `ai` / `push` / `custom`，仅用于展示分类 |
| `base_url` | varchar(500) | 便于在管理端识别，不参与请求 |
| `timeout_ms` | integer | 默认 10000 |
| `max_attempts` | integer | 默认 3 |
| `retry_policy` | jsonb | `{ retryableKinds, baseSeconds, maxSeconds }`，覆盖全局默认 |
| `capture` | varchar(10) | `none` / `meta` / `full`，控制请求与响应体留存 |
| `alert_on_failure` / `silence_window_seconds` | boolean / integer | 转终态时的告警与进程内静默窗口 |
| `inject_traceparent` | boolean | 出站注入 `traceparent`（W3C），默认 false |
| `inject_idempotency_key` | boolean | 出站注入 `Idempotency-Key`，默认 false |
| `enabled` / `is_system` | boolean | 停用后新调用按默认策略记录（不阻断）；预置档案不可删 |
| `deleted_at` | timestamptz | 档案可软删除 |

### 3.2 `external_trace`

`source`（来源模块 code）/ `source_ref`（业务引用，如 `push_delivery.batch_id`）/ `name`（动作名）/ `status`（`running` `success` `partial` `failed`）/ `call_total` / `call_success` / `call_failed` / `duration_ms` / `trace_key`（W3C 32 hex，可空）/ `request_id` / `operator_id` / `operator_name` / `operator_type` / `context`（jsonb ≤4KB，脱敏）/ `created_at` / `updated_at`。

### 3.3 `external_call`

`trace_id`（`onDelete: set null`）/ `parent_call_id`（自引用，前置依赖）/ `step_index` / `system` / `operation` / `kind`（`http` `sdk` `stream` `internal`）/ `method` / `url` / `status`（见 §6）/ `attempt_count` / `max_attempts` / `next_retry_at` / `lease_expires_at` / `error_kind` / `last_error` / `retry_after_seconds` / `http_status` / `duration_ms` / `response_size` / `request_snapshot`（jsonb）/ `response_body`（text ≤2000）/ `replay_mode`（`none` `handler` `http`）/ `replay_key` / `replay_payload`（jsonb ≤8KB）/ `idempotency_key` / `span_id`（16 hex）/ `parent_span_id` / `request_id` / `operator_*` / `started_at` / `created_at`。

### 3.4 `external_call_attempt`

`call_id`（`onDelete: cascade`）/ `attempt_no` / `trigger`（`auto` `manual`）/ `status`（`success` `failed` `aborted`）/ `duration_ms` / `http_status` / `error_kind` / `error` / `response_body` / `operator_id` / `operator_name` / `started_at` / `created_at`。

`external_call.last_error` 只留最后一次失败原因，**失败时序必须查 attempt**：第 1 次超时、第 3 次 503、第 4 次人工重试成功——这正是 attempt 独立成表的原因（DR-2）。

## 4. 采集层

### 4.1 入口契约

```ts
// ① 链路作用域：一次业务动作 = 一条链
const trace = startTrace({ source: "push", name: "push.send", sourceRef: batchId });
await trace.call({ system, operation, kind, method, url }, () => doWork());
trace.skip({ system, operation }, "上游步骤失败，跳过");
await trace.finish();                                    // 汇总计数与状态

// ② 包裹式单调用（无 trace 时自动开一条单调用链）
await runExternalCall({ system, operation, replay }, async (ctx) => { /* … */ });

// ③ 事后记录（已有结果，如适配器返回后）
recordExternalCall({ ...opts, success, duration, status, error, responseBody });

// ④ 自带观测的 HTTP 客户端（推荐所有新调用）
await externalFetch({ system, operation, method, url, requestBody }, { transport? });

// ⑤ 流式调用
for await (const chunk of observeExternalStream(stream, opts)) { /* … */ }
```

`operation` 必须是**代码常量**（如 `chat.completions`、`webhook.push`），禁止拼接 id 或路径参数——它是指标标签，拼动态值会打爆基数。

### 4.2 `transport` 注入

```ts
type HttpTransport = (req: ObservedHttpRequest) => Promise<Response>;
externalFetch(opts, { transport?: HttpTransport });   // 缺省 globalThis.fetch
```

`transport` 是 Demo 调试台与单测的支点：注入零网络实现即可把快照、状态机、退避、重试整条链路真实走一遍，不依赖端口、出网或全局 `fetch` mock。`http-client.mock.ts` 提供 `createMockTransport()`，Demo 与测试共用。

### 4.3 采集级别 `capture`

`none` 只存元数据；`meta` 存脱敏后的请求摘要与响应摘要（默认）；`full` 另存完整脱敏快照。**失败调用强制至少 `meta`**——排障必需的字段不允许被配置关掉。

### 4.4 脱敏

纯函数 `redactValue` / `redactHeaders` / `redactUrl`：header 键命中 `authorization` / `cookie` / `set-cookie` / `x-*-key` / `x-api-key` / `x-token` / `token` / `secret` / `password` → `***`；body 递归脱敏同名键与 `Bearer xxx` 串；URL 的 `token` / `key` / `secret` / `sign` / `signature` query 值打码。键名按「词」判定而非子串（`authorization` 不会被 `auth` 重复命中），且复数与单数等价——因此 `access_tokens` 会打码，`max_tokens` 因含 `tokens` 词也会打码，这是有意的过度打码：少记一个模型参数不影响排障，漏掉令牌不可接受。截断：body 2000、快照 4KB、replay payload 8KB。

### 4.5 错误归因与可重试集

| 归因 | 触发 | 可重试 |
|---|---|---|
| `auth` | 401 / 403 | 否 |
| `rate_limit` | 429（或 `Retry-After` 存在） | 是 |
| `http_5xx` | ≥ 500 | 是 |
| `http_4xx` | 其余 ≥ 400（含 408 视为超时） | 否 |
| `timeout` | `ETIMEDOUT` / `AbortSignal.timeout` | 是 |
| `network` | `ECONNREFUSED` / `ENOTFOUND` / `ECONNRESET` / `EPIPE` | 是 |
| `parse` | 响应体无法解析为预期结构 | 否 |
| `config` | 渠道 / 厂商 / 目标配置缺失或非法 | 否 |
| `aborted` | 调用方主动取消（`AbortError`） | 否（且不计失败率） |
| `unknown` | 其余 | 否 |

可重试集 = `timeout | network | http_5xx | rate_limit`；可在 `external_target.retry_policy.retryableKinds` 按系统收窄，不可放宽到非幂等归因。

## 5. 写入与一致性

| 写什么 | 时机 | 方式 | 理由 |
|---|---|---|---|
| `external_trace` 初始行 | `startTrace` | **同步 insert** | 保证 `call.trace_id` 外键成立，进程中断也不产生孤儿 call；链是业务动作级，频率低 |
| `external_trace` 汇总 | `finish` | 缓冲 update | 低频，可与 call 同批 |
| `external_call` | 调用结束 | 缓冲 insert | 高频路径，绝不阻塞业务 |
| `external_call_attempt` | 每次尝试结束 | 缓冲 insert | 同上 |
| 重试相关写 | `retryExternalCall` | **同步写**（先 `flushExternalCalls()` 再查） | 手动点击需立即可见，不能等 2s 缓冲 |

BatchWriter 参数：`flushInterval 2000ms` / `batchSize 100` / `maxBufferSize 2000`；flush 内按 `trace → call → attempt` 顺序写入以保证外键；定时器 `unref`；`bootstrap` 优雅关闭时 `flushExternalCalls()` 纳入统一刷入。

**观测写入失败只 `warn` + 指标，绝不抛**：可观测性不得因自身故障中断业务。`startTrace` 的同步 insert 失败时降级为 `traceKey = null`，后续 call 照常缓冲写入（无链归属，但过程不丢）。

## 6. 状态机与重试引擎

```mermaid
stateDiagram-v2
  [*] --> running
  running --> success
  running --> failed
  running --> skipped: 上游失败跳过（failMode=continue 的对价）
  running --> canceled: 主动取消（不计失败率）
  failed --> running: claim（自动退避到期 / 手动重试）
  running --> dead: 不可重试归因 或 达最大尝试数
  failed --> dead: 同上
```

- **自动重试**：调度任务 `*/2 * * * *` → `retryDueExternalCalls(50)`
- **手动重试**：管理端单条「重试」/ 链路级「重试全部失败步骤」，权限码 `external-call:retry`，落操作审计
- **抢占**：`UPDATE external_call SET status='running', attempt_count=attempt_count+1, lease_expires_at=now()+lease WHERE id=$1 AND status IN (...) AND (next_retry_at IS NULL OR next_retry_at<=now()) RETURNING *`；返回空即已被别处处理，避免并发双发
- **租约回收**（DR-3）：重试任务开头 `reclaimStuckCalls()`，把 `status='running' AND lease_expires_at < now()` 的记录重置为 `failed` 并补一条 `attempt(trigger=auto, status=aborted)`——否则 worker 崩溃会让调用永久卡死
- **退避**（DR-1）：`delay = max(base/4, random(0, min(max, base × 2^(n-1))))`，full jitter 防上游恢复瞬间的重试风暴；上游返回 `Retry-After` 时优先采用（clamp 到 `maxSeconds`）
- **终态**：不可重试归因或达最大尝试数 → `dead`，`next_retry_at = null`，触发 `onCallDead` → 运维告警
- **僵死链路收尾**：进程在链路中途退出会让 `external_trace` 永久停在 `running`；重试任务顺带把超过 15 分钟仍 `running` 的链按 `failed` 收尾（链以秒计，15 分钟必然无后续）
- **人工重试不受退避约束**：`next_retry_at` 只约束自动重试；用户点了「重试」就应立刻执行，而不是回一句「还没到时间」
- **双模重放**（DR-5）：

| 模式 | 机制 | 适用 | 约束 |
|---|---|---|---|
| `handler`（默认） | `replay_key` / `replay_payload` 存业务快照，分发到 bootstrap 注册的重放器 | 有业务语义、需幂等判断 | 重放器缺失时手动重试置灰并说明 |
| `http` | 脱敏后的方法 / URL / 头 / 体快照原样重放 | 幂等只读查询 | 必须由调用方显式声明 |
| `none` | 不可重试（AI 生成类等有副作用与费用的调用） | 生成 / 写操作 | UI 显式说明原因 |

## 7. 指标、日志与告警

| 指标 | 类型 | 标签 |
|---|---|---|
| `external_calls_total` | Counter | `system` `operation` `outcome`（= 调用最终状态，每次实际发出计一次） |
| `external_call_duration_seconds` | Histogram (0.01–120) | `system` `operation` |
| `external_call_attempts_total` | Counter | `system` `outcome` `trigger` |
| `external_call_failures_total` | Counter | `system` `error_kind` |
| `external_call_retry_queue_depth` | Gauge | —（每次重试扫描时刷新） |
| `external_traces_total` | Counter | `source` `status` |

`renderMetrics()` 改为**遍历注册表全量输出**：此前只手写渲染 5 个指标，`push_*` 与 `notify_ops_*` 全部没进 Prometheus 输出（指标存在但抓不到），属结构缺陷，一并修正。

注册表（metrics 与本文的观测注册表）挂 `globalThis` 共享，因此取值时**保留已存在实例、只补缺字段**：长驻进程热更新时全局对象是上一版代码建的，直接返回会让新指标是 `undefined`，埋点处一行 `.inc()` 就会抛进业务路径（实测表现为两个 `*/2` 任务持续报错、告警连发、链路收尾写不进去而永久 `running`）。同理 `trace.finish()` 内部按「先落汇总、后埋指标」排列并整体包 try/catch——收尾失败只记 warn，绝不改写业务结果。

日志级别按 AGENTS「日志约定」：成功 `debug`、可重试失败 `warn`、转终态 `error`、自动重试 `debug`、手动重试与链路完成 `info`。外部调用观测由本模块统一收口，调用方**不得**再额外打成功日志。

告警：`dead` 转终态经 `setExternalCallHooks({ onCallDead })` 接线到 `notifyOps`（受 `alert_on_failure` 与静默窗口约束）；观测模块自身产生的出站调用标记 `source: "observability"` 直接静默，防告警递归。

## 8. 管理端

侧边栏独立成组「外部调用」（位于「推送管理」之后）：调用记录 / 调用链 / 调用分析 / 外部系统。它面向第三方集成观测，与「日志审计」（用户操作与运行日志）不是同一类信息，故不混在同一组里。

| 路由 | 内容 |
|---|---|
| `/admin/external-calls` | 调用记录：列表 + 统计卡 + 详情抽屉（尝试时间线 / 快照 / 业务深链 / 重试） |
| `/admin/external-calls/traces` | 调用链列表（一次业务动作一行）。两个视角各占一个菜单项，`AdminNav` 按**最长前缀唯一命中**高亮，父子级路由不会同时亮 |
| `/admin/external-calls/traces/$id` | 链路瀑布图 + 链级「重试全部失败步骤」 + 步骤明细 |
| `/admin/external-calls/analytics` | `system × operation` 的量 / 失败率 / P50·P95·P99 / 重试次数 / 归因 Top |
| `/admin/external-calls/targets` | 外部系统档案 CRUD + 24h 成功率 |
| `/admin/external-calls/export` | CSV 导出（与列表同套筛选，上限 1 万行） |
| `/admin/demo/external-call` | Demo 调试台（§9） |

列宽（预算 1359）：时间 165 + 状态 100 + 外部系统 130 + 操作 160 + 尝试 80 + 耗时 100 + 错误归因 110 + 错误信息 **340（弹性）** + 操作列 `actionsWidth("详情","重试")` 170 = **1355**。

权限码：`external-call:view` / `external-call:retry` / `external-call:export` / `external-call:config`。重试与档案变更均落 `logCrud` 审计。

## 9. Demo 调试台

`/admin/demo/external-call`，权限复用 `demo:view`。零外部依赖、零出网（`createMockTransport`），生产环境同样安全：

| 区块 | 演示 | 验证 |
|---|---|---|
| 单次调用 | success / 4xx / 5xx / timeout / network / 慢响应 / 大响应体 + 采集级别 | 归因、耗时、截断、capture |
| 多步链路 | 三步（取 token → 查询 → 推送），可指定第 N 步失败与 `failMode` | `startTrace`、`stepIndex`、`partial`、瀑布数据 |
| 手动重试 | 对失败步骤重试（demo 重放器第二次成功） | 退避、终态、attempt 留痕、重放器缺失提示 |
| 流式观测 | 正常结束 / 流内抛错 / 消费者中途放弃 | 流式生命周期收口 |
| 脱敏与采集 | 展示落库后的快照实际内容 | 打码生效、`capture: none` 不落体 |
| 真实调用 | 调已配置 AI 厂商 `/models` | 真实 HTTP + 真实 target 端到端 |

## 10. 接入范式

新增需要调外部系统的业务模块，按「业务动作 → 链路 → 步骤」组织：

```ts
const trace = startTrace({ source: "my-module", name: "my-module.sync", sourceRef: entityId });
try {
  const token = await trace.call(
    { system: "partner", operation: "fetch_token", kind: "http", method: "POST", url, replay: { mode: "http" } },
    () => externalFetch({ ... }),
  );
  await trace.call(
    { system: "partner", operation: "push_data", kind: "http", method: "POST", url, replay: { mode: "handler", key: entityId } },
    () => externalFetch({ ... }),
  );
} finally {
  await trace.finish();
}
```

- 单步失败不影响后续时用 `trace.skip()` 显式留痕，链路状态落 `partial`
- 需要人工可重试的步骤，必须声明 `replay`：业务语义重试用 `handler` + 在 bootstrap 注册重放器，幂等只读用 `http`，生成类调用用 `none`
- 两步之间存在依赖（B 依赖 A 的 token）时，B 用 `parentCallId` 指向 A，瀑布图因此能表达先后关系
- 现有实例：`src/services/push`（一次场景投递 = 一条链，多渠道路径天然多步）、`src/shared-services/ai`（`/models` 拉取 + `completions` 调用，生成类不可重试）

将来若新增 Webhook 类业务模块，直接复用本范式：一次触发一条链、每个外部端点一个 call、签名与取 token 各自成步——无需为观测再建一套表。

## 11. 决策记录

| 编号 | 决策 | 理由 |
|---|---|---|
| DR-1 | 指数退避带 **full jitter** | 上游恢复瞬间所有等待中的调用同时重试会自造风暴 |
| DR-2 | Attempt 独立成表 | `external_call` 只能留最后一次错误，失败时序与「谁点的重试」必须独立留痕 |
| DR-3 | `running` 带租约并回收 | 无租约时 worker 崩溃会让调用永久卡在 `running`，永不重试 |
| DR-4 | ID 与 W3C Trace Context 对齐（`trace_key` 32 hex / `span_id` 16 hex） | 主键仍守项目 uuid 约定；对齐后将来导出 OTel 或注入 `traceparent` 无需改表 |
| DR-5 | 重试双模 + `none` 三态 | 通用 HTTP 快照重放简单但危险，业务重放器安全但需接入；用显式声明取代隐式假设 |
| DR-6 | 观测层不做熔断拦截 | 静默短路会让业务方误判成功，越过了「可观测」的职责边界 |
| DR-7 | 观测写入失败不抛异常 | 可观测性故障不得中断业务 |
| DR-8 | 指标标签只用代码常量（`system` / `operation`） | 拼入 id 或路径会打爆时间序列基数 |
| DR-9 | 单向缓冲写入 + 仅 trace 初始行同步 | 平衡「不阻塞业务」与「外键成立 / 崩溃不产生孤儿」 |

## 12. 验收与测试

单测覆盖：脱敏与截断纯函数、错误归因与可重试判定、退避与 `Retry-After` 解析、租约回收、重试 claim 与双模分发、清理、`transport` 注入路径、Demo 场景编排、档案策略回退、列表筛选与统计聚合。列表列工厂纳入 `column-budget.test.ts` 守门。

手工验收：Demo 六个区块逐一点通 → 记录均出现在列表页 → 详情 / 瀑布 / 单步重试可用 → `push` 测试发送产生 `source=push` 链路 → `/api/metrics` 含全部 `external_*` 与既有 `push_*` / `notify_*` → 进程退出无缓冲区未刷入告警。
