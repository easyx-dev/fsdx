# 推送与通知系统

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`app/src/services/push/`（投递引擎：渠道 / 策略 / 模板 / 投递）、`app/src/services/notify/`（编排：用户通知 / 运维通知）、`app/src/services/message/`（站内信）、`app/src/db/schema/push.ts`（四张表）
> 引用关系：← 被 AGENTS「其他基础设施」与 architecture-overview 引用；→ 引用 [external-call-observability](external-call-observability.md)（外部调用观测与重试；一次场景投递经 `startTrace` 记一条链路）、`metrics`（指标）、`scheduler`（重试与清理任务）、`config`（运维收件人）
> 更新触发：推送表结构、渠道类型 / 适配器协议、策略语义（渠道阶梯 / 告警 / 静默）、预置数据、权限码变更时

## 1. 定位与边界

全站**唯一的出站通道**：邮件、短信、钉钉 / 企微 / 飞书群机器人、自定义 HTTP 接口，全部经此模块发出。它替换掉当前散落在三处的旧路径：

| 旧路径 | 位置 | 替换后 |
|---|---|---|
| 邮件发送（读 `smtp_*` 系统配置） | `src/shared-services/mail` | push 的 `email` 适配器 |
| 短信发送（仅阿里云，读 `sms_*`） | `src/shared-services/sms` | push 的 `sms` 适配器 + 服务商注册表 |
| 通知外发（站内信附带外发，按用户 `user_config.notify_channels` 逐个发） | `src/shared-services/notify` | 删除；端点能力进适配器，编排进 `src/services/notify` |

刻意不做的事：

| 不做 | 原因 | 升级触发 |
|---|---|---|
| 入站 Webhook 接收 | 本模块只负责出站，接收属业务网关职责 | 需要接收第三方回调 |
| 跨渠道条件编排（「站内信未读 1 小时再发邮件」） | 站内信不进渠道链，只是并列的留痕动作 | 产品需要催办 / 升级通知 |
| 可视化 workflow 编辑器 | 策略数量在个位数，表单足够 | 策略超过 20 条且频繁变更 |
| 定时渠道探活 | 只做管理端「测试发送」的主动探活，不做后台轮询 | 需要 SLA 级渠道健康度 |
| 分布式追踪 | 无 OTel 基础设施；`requestId` + `batchId` + `deliveryId` 三级 ID 已能串联 | 引入链路追踪体系 |
| 用户级端点（自建 webhook / 机器人） | 见决策 DR-3：端点属渠道，须由管理员配置 | 出现「每人接自己的群」的真实需求 |
| 用户级偏好矩阵（按场景 × 渠道退订） | 站内信必达，外发只服务必达类通知，退订无意义 | 出现营销类 / 可选订阅通知 |

## 2. 概念模型

五个概念，一个概念只归一处：

| 概念 | 存储 | 归属 | 定义 |
|---|---|---|---|
| **Channel 渠道** | `push_channel` | `src/services/push` | 管理员配置的传输通道：邮件 / 短信 / 机器人 / HTTP，含凭据与协议细节 |
| **Policy 策略** | `push_policy` | `src/services/push` | 一个业务场景 → 一条**渠道阶梯**（组序列，组内并行、组间降级）+ 失败处置规则 |
| **Template 模板** | `push_template` | `src/services/push` | 本地内容模板，`{{var}}` 占位符，渲染出标题 / 正文 |
| **Delivery 投递** | `push_delivery` | `src/services/push` | 单条「某渠道 × 某接收地址」的投递尝试记录 |
| **Inbox 站内信** | `message` | `src/services/message` | 本地持久化留痕，不参与渠道链 |

```mermaid
flowchart LR
  SCENE["业务场景<br/>scene code"] --> POLICY["策略<br/>stages 渠道阶梯"]
  POLICY --> CH1["渠道 A"]
  POLICY --> CH2["渠道 B"]
  POLICY --> TPL["模板（可选）"]
  CH1 --> AD["适配器<br/>email / sms / robot / http"]
  CH2 --> AD
  AD --> EXT["外部系统"]
  POLICY -.->|每次投递| DEL["投递记录"]
  BIZ["业务层"] -->|"并列动作"| INBOX["站内信"]
```

**站内信不在渠道链内**：它不是「可能失败的传输」，而是「必须留下的记录」。顺序由业务层（`notify`）决定——先写站内信，再调推送。

## 3. 分层与模块职责

```mermaid
flowchart TB
  subgraph L4["表现层"]
    R1["/admin/push/*"]
    R2["/admin/messages · /messages"]
    R3["captcha 路由 + SFn"]
    R4["middleware/sf-error-logger"]
  end
  subgraph L3["编排层 · services"]
    NOTIFY["**services/notify**<br/>用户通知 · 运维通知"]
    PUSH["**services/push**<br/>渠道 · 策略 · 模板 · 投递"]
    MSG["services/message<br/>站内信"]
    CAP["services/captcha"]
  end
  subgraph L2["适配器 · services/push/adapters"]
    AD1["email"] --- AD2["sms"] --- AD3["robot"] --- AD4["http"]
  end
  subgraph L1["共享能力 · shared-services"]
    BASE["config · logger · metrics<br/>external-observability<br/>scheduler · request-context"]
  end
  R1 --> PUSH
  R2 --> MSG
  R3 --> NOTIFY
  R4 --> NOTIFY
  NOTIFY --> MSG
  NOTIFY --> PUSH
  PUSH --> AD1 & AD2 & AD3 & AD4
  PUSH --> BASE
```

| 模块 | 职责 | 依赖 | 反向依赖 |
|---|---|---|---|
| `src/services/push` | 按场景取策略、解析渠道阶梯、逐组投递、重试、记录、失败回调 | `src/shared-services/*`、适配器 | 不依赖 `message`、`notify` |
| `src/services/notify` | 决定「要不要发、发给谁」——写站内信、解析接收地址、调推送；运维告警的静默与兜底 | `push`、`message`、`config` | 被业务层调用 |
| `src/services/message` | 站内信：写入、读侧（收件箱 / 未读 / 已读 / 删除）、管理端全量列表 | 无 | 被 `notify` 与路由调用 |

`message` 与 `push` **互不依赖**，由 `notify` 串联：`message` 不会因为要发通知而反向持有推送逻辑，`push` 也不会因为要兜底站内信而持有用户概念。

### push 对外接口

```ts
/** 投递：按策略阶梯落记录、重试、失败回调告警 */
export async function send(input: SendInput): Promise<SendResult>;
/** 重试到期投递（定时任务调用） */
export async function retryDueDeliveries(limit: number): Promise<RetryResult>;
/** 管理端测试发送：指定渠道直发，仍落投递记录便于追溯 */
export async function sendTest(input: SendTestInput): Promise<SendResult>;
/** 注入宿主能力：渠道失败 / 场景耗尽回调 */
export function setPushHooks(hooks: PushHooks): void;
```

业务代码**不直接调用 `push.send`**，一律经 `notify`；例外只有两个：`notify` 自身，以及管理端的「测试发送」。

### notify 对外接口

```ts
/** 用户通知：写站内信（必达）+ 按用户档案邮箱外发 */
export async function notify(input: NotifyInput): Promise<NotifyResult>;
/** 运维通知：告警外发 + 静默聚合 + 站内信兜底 */
export async function notifyOps(input: NotifyOpsInput): Promise<void>;
```

## 4. 数据模型

`push_channel` / `push_policy` / `push_template` 三张配置表均带 `is_system`（预置项，不可删除）与 `deleted_at`（软删除），`code` 唯一性只约束未删除行（`WHERE deleted_at IS NULL` 的部分索引，允许软删除后同名重建）。

| 表 | 关键列 | 说明 |
|---|---|---|
| `push_channel` | `code` / `name` / `type` / `enabled` / `target` / `secret` / `config` | `secret` 为凭据 JSON；`target` 为端点类渠道的目标 URL |
| `push_policy` | `code` / `stages` / `template_code` / `alert_on_failure` / `silence_window_seconds` / `enabled` | `stages` 为有序 `PolicyStage[]` |
| `push_template` | `code` / `channel_type` / `format` / `title` / `content` / `variables` | `format` 取 `text` / `markdown` / `html` |
| `push_delivery` | `batch_id` / `scene` / `stage_index` / `dedupe_key` / `event_key` / `channel_id` / `channel_snapshot` / `recipient` / `status` / `attempts` / `next_retry_at` / `error_kind` / `request_id` | 日志性质，不软删，由清理任务硬删 30 天前终态记录 |

投递状态机：`pending → sending → success | failed → dead`。`push_delivery` 索引 `(status, next_retry_at)` 供重试扫描、`(batch_id)` 供链路查询、`(scene, created_at)` 与 `(created_at)` 供列表筛选。

`channel_snapshot` 只存 `{ code, name, type }`，**不含凭据**，渠道被删后投递记录仍可溯源。`stage_index` 记录该投递属于第几组，用于还原「第几组第几个渠道」的降级链路。

`message` 表调整：`type`（无约束 varchar，当前只有 `system`）→ `category`，收敛为 `system` / `notification` / `ops` 三值并加约束，消息中心的筛选由字符串模糊匹配变为枚举过滤。

## 5. 渠道与适配器

适配器的共同契约：**只返回结构化结果** `{ ok, errorKind, httpStatus?, error? }`，不记日志、不埋指标——埋点集中在 dispatch 一处，新增渠道不会漏埋。

| type | 协议 | 凭据 / 配置 |
|---|---|---|
| `email` | nodemailer，主题 + HTML / 纯文本 | SMTP host / port / TLS / 账号 / 发件人 / reply-to |
| `sms` | 阿里云短信 SDK（见下） | AccessKey + 签名 + 模板列表 |
| `dingtalk` / `wecom` / `feishu` | 各家机器人 JSON 报文 + HMAC-SHA256 加签 | 端点 URL（`target`）+ 可选加签密钥 |
| `http` | 通用 HTTP：method / headers / bodyTemplate / auth（none / bearer / basic / hmac）/ timeout / successPath | 端点 URL + 凭据 |

### 5.1 短信：账号 + 多模板

**一个服务商账号 = 一条渠道**，服务商模板是该账号下的子条目（同一 AccessKey 无需在多条渠道里重复填写）：

```ts
export interface SmsTemplateEntry {
  /** 本地调用标识，渠道内唯一 */
  code: string;
  /** 阿里云 templateCode */
  templateId: string;
  /** 变量顺序：按此顺序从 variables 取值填入服务商模板 */
  variableKeys: string[];
  /** 覆盖渠道默认签名（同账号多签名） */
  signName?: string;
  description?: string;
}
```

多账号场景全部由「一条策略里放多个渠道组」表达：验证码与营销分账号（分别挂在两条策略上）、主备切换（同策略按顺序放两个账号组）、同账号多签名（模板级覆盖）。

服务商注册表（`adapters/sms/providers.ts`）声明每个服务商的元数据（参数形态：命名 JSON vs 位置数组），驱动管理端表单字段与校验。当前**只注册阿里云**（决策 DR-2），新增服务商 = 加一个 adapter 文件 + 注册元数据。

### 5.2 两套「模板」的区别

| | `push_template` | `SmsTemplateEntry` |
|---|---|---|
| 作用 | 渲染出最终标题 / 正文 | 指定服务商已审核的模板 ID |
| 适用 | email、机器人、http | 仅 sms |
| 文案归属 | 本地（`{{var}}` 替换） | **服务商控制台**，本地只决定用哪个模板、填什么变量 |

### 5.3 两类接收人

```ts
export type PushRecipient =
  | { kind: "email" | "sms"; address: string }
  | { kind: "endpoint" };
```

| 形态 | 用于 | 地址来源 |
|---|---|---|
| `email` / `sms` | 邮件、短信渠道 | 用户档案邮箱（见 §6）或调用方直传 |
| `endpoint` | 群机器人、自定义 HTTP | 渠道自身的 `target`，无需外部地址 |

`send` 按接收人形态匹配渠道类型：`endpoint` 只投给自带端点的四类渠道，不匹配时**静默跳过**（不计失败）。因此调用方可以安全地同时传入地址接收人与端点接收人——`notifyOps` 恒带一条 `{ kind: "endpoint" }`，策略里配了群机器人就能收到，没配则自动忽略。

## 6. 编排层 notify

### 6.1 用户通知

```
notify({ user, title, content?, scene?, link? })
  ├─ 写站内信（必达，失败即抛错——站内信都写不进去属系统故障）
  └─ 解析接收地址 → push.send({ scene: scene ?? "notification-default", recipients })
```

**接收地址取用户档案邮箱**（`admin_user.email` / `client_user.email`），不引入独立的地址簿表（决策 DR-3）。短信地址模板不假设存在：账号表没有手机号字段，业务若需要短信外发，由业务侧显式传 `recipients: [{ kind: "sms", address }]`。

外发失败**不影响**站内信已落库的事实，也不向上抛错——通知的外发是尽力而为，结果看 `push_delivery` 记录与指标。

### 6.2 运维通知

```
notifyOps({ eventKey, title, content })
  ├─ 静默窗口判定（进程内 Map，按 eventKey；窗口内只累加计数，不投递）
  ├─ 站内信兜底（接收人 = 持有 push:ops 权限的管理员，动态解析）
  └─ push.send({ scene: "ops-default", recipients: [地址..., { kind: "endpoint" }] })
```

三条硬约束：

1. **永不抛错**：`notifyOps` 被 `captcha` 的 catch 与 `sf-error-logger` 调用，一旦抛出会被再次捕获并二次触发，形成递归。
2. **防递归**：`ops-default` 策略的 `alertOnFailure` 强制 `false`，运维通知自身失败只记日志与指标。
3. **防风暴**：同一 `eventKey` 在静默窗口内只投递首条，后续仅累加计数（进程内 Map，零 IO）；窗口长度取 `ops-default` 策略的 `silenceWindowSeconds`（管理端可调，策略缺失时回落 300 秒）；进程重启丢窗口，至多多发一条明细，可接受。

运维收件地址来自系统配置 `ops_notify_recipients`（逗号分隔的邮箱列表，管理员在系统配置页维护），不放在策略里——策略持有的是渠道，不是人。

## 7. 策略与渠道阶梯

### 7.1 阶梯模型

策略不是「一条扁平渠道链」，而是**有序的渠道组序列**：

```ts
export interface PolicyStage {
  /** 组内渠道并行投递 */
  channelIds: string[];
  /** 组名（管理端展示，如「主渠道」「备用」） */
  label?: string;
}
```

投递规则固定为 **组内并行、组间串行降级**：

```
对每个接收人：
  依次遍历每个 stage
    ├─ 组内全部渠道并发投递（组内任一成功即视为本台阶达标）
    └─ 全组失败 → 进入下一 stage
  最后一个 stage 也失败 → 场景耗尽告警
```

| 场景 | stages 配置 | 效果 |
|---|---|---|
| 验证码逐个降级 | `[{A1}, {A2}, {A3}]` | 串行，首个成功即停 |
| 运维告警广覆盖 | `[{邮件, 短信}]` | 单组内全部并发 |
| 邮件+企微并行，全失败降级短信 | `[{邮件, 企微}, {短信}]` | 分组降级 |
| 多层阶梯 | `[{A}, {B, C}, {D}]` | 组内并行、组间降级 |

**为什么不做 `sequential` / `parallel` 开关**：这两个维度正交——「组内并发」与「组间降级」可以同时存在。压成一个开关会丢掉「主组全部失败才降级」的表达力（邮件成功就停，企微永远收不到）。决策记录见 DR-6。

### 7.2 选路与逃生口

`send({ channelCode })` 绕过策略直接投递单条渠道，用于验证码等需要确定「用哪个账号发」的关键链路；仍落投递记录。

### 7.3 失败处置与退避

| 情形 | 行为 |
|---|---|
| 组内单渠道失败（组内还有其它渠道） | 记 `failed`，`alertOnFailure` 为真时回调告警，同组其它渠道继续 |
| 组内全部失败（还有后续 stage） | 进入下一 stage 降级 |
| 最后一个 stage 全失败 | 场景耗尽告警（`eventKey = push.scene.exhausted:{scene}`） |
| 可重试失败（`timeout` / `network` / `http_5xx`） | `next_retry_at` 指数退避，达 `maxAttempts` 转 `dead` |
| 不可重试失败（`auth` / `config` / `http_4xx`） | 直接 `dead` |
| `dead` | 终态，管理端可手动重发 |

退避公式：`delay = min(60s × 2^(attempts-1), 30min)`，默认 `maxAttempts = 5`。

失败归因 `errorKind`：`auth` / `timeout` / `http_4xx` / `http_5xx` / `config` / `network` / `unknown`。凭据错与网络抖动的处置完全不同，混在单一失败率里无法定位。

### 7.4 预置策略

| code | 阶梯默认 | `alertOnFailure` | 静默窗口 |
|---|---|---|---|
| `email-verify-code` | `[{default-email}]` | ✅ | 0 |
| `sms-verify-code` | `[{default-sms}]` | ✅ | 0 |
| `notification-default` | `[{default-email}]` | ⬜ | 0 |
| `ops-default` | `[{default-email, default-sms}]` | ❌（强制） | 300 |

预置策略不可删除，但 `stages` / `alertOnFailure` / 静默窗口 / 启停全部可在线修改，保存即生效（无缓存）。三个可调项都有运行时消费方：`alertOnFailure` 在投递转终态时决定是否回调告警（测试发送恒不告警），`silenceWindowSeconds` 由 `notifyOps` 读取，`stages` 每次投递即时解析。

## 8. 观测性

| 层 | 载体 | 回答 |
|---|---|---|
| Metrics | Prometheus | 整体健康吗？成功率跌了吗？积压了吗？ |
| Logs | pino 结构化 | 这一次为什么失败？ |
| Records | `push_delivery` | 这条通知发给谁了？能重发吗？ |

指标（埋点集中在 `push-dispatch.server.ts`）：

| 指标 | 类型 | 标签 |
|---|---|---|
| `push_delivery_total` | Counter | `channel` / `scene` / `status` |
| `push_delivery_duration_seconds` | Histogram | `channel` |
| `push_channel_failures_total` | Counter | `channel` / `reason`（即 `errorKind`） |
| `push_queue_wait_seconds` | Histogram | `scene` |
| `notify_ops_total` | Counter | `event_key` / `result`（delivered / suppressed / failed） |

日志级别：投递成功 `debug`（per-delivery 高频）、可重试失败 `warn`、转 `dead` `error`、场景耗尽 `error`、配置变更 `info`。异步重试脱离 ALS 上下文，`requestId` 从 `delivery.request_id` 取出后直接写入日志字段。

**脱敏边界**：投递记录的 `recipient` 存原始地址（重试与手动重发需要它）。**管理端界面展示原始值**——运维要核对「这条到底发给谁了」，遮蔽会把排障变成翻库；脱敏只发生在**受众更广或对外的面**：pino 日志按 `src/utils/mask.ts` 脱敏，客户端侧展示同样走该工具。端点类接收人是 `channel:{code}`，不含敏感信息、原样展示。凭据（`secret`）在**管理端回显原文**（便于核对与修正，见 DR-1），客户端任何路径都取不到（推送 SFn 全量经管理端 guard，由 `push-guard.test.ts` 守门）。

**自监控死锁**：推送系统整体故障时它自己的告警通道同时失效。告警不依赖 push——外部 Prometheus 抓 `/api/metrics`（已有无鉴权端点），由 Alertmanager 判定：

```yaml
- alert: PushDeliveryFailing
  expr: rate(push_delivery_total{status="failed"}[5m]) > 0.1
- alert: PushAuthFailure
  expr: rate(push_channel_failures_total{reason="auth"}[5m]) > 0
- alert: PushQueueBacklog
  expr: histogram_quantile(0.9, rate(push_queue_wait_seconds_bucket[5m])) > 300
- alert: PushDeadLetter
  expr: increase(push_delivery_total{status="dead"}[10m]) > 0
- alert: OpsNotifySuppressed
  expr: rate(notify_ops_total{result="suppressed"}[10m]) > 20
```

## 9. 预置数据与保护

| 类型 | 内容 | 保护 |
|---|---|---|
| 渠道 | `default-email`（邮件）、`default-sms`（短信，阿里云） | `is_system`，不可删除；凭据为空、默认**停用**，待运维填写 |
| 策略 | 4 条（§7.4，含短信验证码） | `is_system`，不可删除；阶梯 / 告警开关 / 静默窗口可在线改 |
| 模板 | `verify-code-email`（验证码邮件）、`ops-alert-email`（运维邮件） | `is_system`，不可删除但**可在线编辑** |

`bootstrap` 幂等执行：不存在才创建，已存在不覆盖（保留运维改动）。

危险操作拦截：

| 操作 | 拦截 |
|---|---|
| 删除预置渠道 / 策略 / 模板 | 服务层抛错，操作列置灰并给出原因 |
| 删除被策略引用的渠道 | 抛错并提示「正被 N 条策略使用」 |
| 停用 `default-email` | 二次确认，提示「邮箱验证码与找回密码将不可用」；渠道页常驻 `Alert` |
| 停用 `ops-default` | 二次确认，提示「所有运维告警将静默」 |
| 策略内渠道全部停用 | 列表标红「该场景当前无可用渠道，等同停用」 |

启动健康检查：`email-verify-code` 场景无可用渠道时 `logger.warn` 明确提示登录 / 注册 / 找回密码不可用。

## 10. 迁移与破坏性

**删除的系统配置项（12 项）**：`smtp_host` / `smtp_port` / `smtp_secure` / `smtp_user` / `smtp_pass` / `smtp_from` / `sms_provider` / `sms_aliyun_access_key_id` / `sms_aliyun_access_key_secret` / `sms_aliyun_sign_name` / `sms_aliyun_template_code` / `notify_enabled`。

**删除的表与模块**：`user_config` 表（唯一内容 `notify_channels` 随之消失）、`src/services/user-config`、`src/shared-services/{mail,sms,notify}`、前台「通知渠道设置」组件与管理端同名弹窗。

**表结构调整**：`message.type` → `message.category`（rename + 值收敛 + 约束）；新增四张 `push_*` 表。

**新增系统配置**：`ops_notify_recipients`。

升级后必须操作：在「渠道管理」填写 SMTP（与短信，如需要）凭据并启用渠道，否则验证码与找回密码不可用。

迁移流程按项目约定：`pnpm db:generate`（`type` → `category` 交互选 rename）→ 人工审查生成的 SQL（确认 DROP 对象仅限本次删除项）→ `pnpm db:migrate`。生产由 `bootstrap` 的 `runMigrations()` 自动执行。

## 11. 决策记录

| 编号 | 决策 | 理由 |
|---|---|---|
| **DR-1** | 渠道凭据**明文**入库（`push_channel.secret`），**管理端回显原文、客户端不可达** | 内部管理系统，运维需直接核对该账号是否填对；加密会把「凭据无效」变成「解析失败」这类二级故障。回显让「凭据填错」能直接改，不必删渠道重建。暴露面靠鉴权收口：推送模块的 SFn 全部经 `adminPermGuard` / `adminAuthGuard`，且由 `__tests__/push-guard.test.ts` 机械守门（不允许出现未加 guard 的接口、SFn 数量与 middleware 数量必须一致）；前台页面与客户端可见配置都不涉及渠道表。代价是备份/导出的库文件即凭据，部署文档写明「库文件按机密对待」 |
| **DR-2** | 短信只实现**阿里云**，服务商注册表留扩展位 | 模板不做手机号登录，第二条服务商 SDK 无消费方；新增服务商只是加一个 adapter + 注册元数据 |
| **DR-3** | **不引入用户地址簿**（无 `user_config` / `push_targets`），接收地址取用户档案邮箱；用户级端点一律取消 | 邮箱地址在 `admin_user.email` / `client_user.email` 已有，再存一份是同源重复；账号表没有手机号字段，地址簿的 sms 键没有数据来源；用户级端点放开即引入 SSRF 面与数据外泄面（任意 URL + 服务端主动请求），而收益「每人接自己的机器人」在内部系统里价值低，管理员建一条共享渠道更好（可测试、可停用、有成功率、进投递记录）。原 `user_config.notify_channels` 属未发布特性，删除不产生兼容负担 |
| **DR-4** | `message.type` → `category` 一次性改 | 运维站内信必须与业务通知区分，字符串模糊匹配无法做稳定筛选；属一次性的破坏，越晚改代价越大 |
| **DR-5** | 破坏性变更一次做完（不保留兼容期、不保留旧模块） | 旧路径保留 = 两套发送逻辑并存，配错时无从判断哪条生效；模板基座不存在存量部署包袱 |
| **DR-6** | 阶梯模型不设 `sequential` / `parallel` 开关 | 两者正交，压成一个开关丢掉「组内全部失败才降级」的表达力 |
| **DR-7** | 站内信不进渠道链 | 站内信不是「可能失败的传输」而是「必须留下的记录」，进链会被降级逻辑与重试污染 |

## 12. 已知限制

| 限制 | 说明 | 触发重构的信号 |
|---|---|---|
| 站内信不进阶梯 | 需要「未读 N 分钟后转邮件」时必须让站内信成为阶梯一环（并引入延迟 stage），`notify` 编排模型需重设计 | 产品提出催办 / 升级通知需求 |
| 阶梯无延迟与条件 | stage 之间只有「前组全失败」一种触发，不支持「延迟 N 分钟」「若未读则」 | 需要定时催办 |
| 单实例假设 | 静默窗口为进程内 Map，配置无缓存；多实例各自计算窗口 | 部署多实例 |
| 无偏好矩阵 | 仅渠道级与场景级开关，无「按场景 × 渠道」退订 | 出现营销类通知 |
| 无延迟投递 | 不支持 `deliverAt` 定时发送 | 需要定时 / 免打扰时段 |
| 短信无消费方（模板内） | 模板只发邮箱验证码；`default-sms` 预置为停用，等业务接入 | 业务需要短信通知 |

## 13. 分期落地

| 期 | 内容 | 验收 |
|---|---|---|
| **P1 引擎骨架（无 UI）** | 四表 + `src/types/push` + 渲染 + 配置服务 + dispatch（状态机 / 退避 / 指标）+ email 适配器 + `send` / `retryDueDeliveries` + 预置数据 + 单测 | 能按阶梯发出邮件并留投递记录；`/api/metrics` 出现指标；预置数据幂等 |
| **P2 编排与收敛（破坏性）** | `src/services/notify` + `message.category` 迁移 + 验证码改走 notify + `sf-error-logger` / `scheduler` 接告警 + 删旧模块与 12 项配置 + 删 `user_config` | 注册 / 找回密码走新通道；SFn 异常落到运维策略；旧配置与旧模块消失 |
| **P3 管理端四页** | 渠道（含短信多模板子表 + 测试发送）/ 策略（按组编辑阶梯 + 投放预览）/ 模板 / 投递记录（批次链路 + 重发）+ 5 个权限码 | 列宽守门通过；预置项不可删；被引用渠道不可删；关键渠道停用二次确认 |
| **P4 闭环与文档** | Alertmanager 规则样例、AGENTS 条目、CHANGELOG（`Breaking Changes`）、e2e（渠道页 + 验证码链路，http 适配器指向本地 mock） | 新部署按文档填凭据即可用 |
