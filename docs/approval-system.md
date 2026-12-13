# 通用审批系统

定位：与业务主体解耦的审批引擎。任何业务（表单实例、新闻、外部系统）都能绑定流程；外部系统可经开放 API 发起与处理审批。

- 纯逻辑与视图：`packages/approval`（`schema` / `ai` / `antd` / `designer`），见包内 README
- 表与服务：`app/src/db/schema/approval.ts`、`app/src/services/approval/`
- 开放 API：`app/src/client/routes/api/{user,app}/approval/*`（令牌模型见 [external-access](external-access.md)）

## 对象模型

| 对象 | 说明 |
|---|---|
| `approval_flow` / `_draft` / `_version` | 模板三件套：元数据、单份草稿、不可变发布版本（与表单定义同构，生命周期独立） |
| `approval_binding` | 主体绑定：`subject_type` + `subject_id`（空为类型默认流程），表单场景 `subject_id` 是**表单定义 id** |
| `approval_instance` | 一次提交产生的单据；冻结 `flow_snapshot` 与受理时基线 `base_snapshot`（当前值在 `current_snapshot`） |
| `approval_token` | **执行令牌**：实例当前走到哪些位置（并行分支各持一枚，回退以新 `entry_seq` 重入） |
| `approval_node_run` | 节点运行态：按 `(节点, 轮次, 进入序号)` 记录会签进度、条件跳过、节点耗时 |
| `approval_task` | 一条任务 = 一个审批人对一个节点某次进入的处理；抄送任务创建即完成 |
| `approval_record` | 只增不改的处理记录（意见、附件、变更、时间、回退目标） |
| `approval_chain` / `approval_chain_run` | 跨表单编排规则与运行记录（运行记录的唯一键兼幂等锚点） |
| `api_client` | 开放 API 接入应用（`client_id` / `client_secret` + 用户令牌 / 应用令牌双轨） |

## 状态模型

引擎侧有三态：`status = running | suspended | finished`，结束原因在 `result`（`approved / rejected / returned / withdrawn / canceled`）。

- **挂起**（`suspended`）暂停任务处理、超时决议与催办，令牌与任务都保留，恢复后从原位置继续，不重放推进；
- 退回与撤回都把主体切回可编辑（表单 `returned`）；重提复用同一实例、`round + 1`、**从开始节点重走**并重置本轮基线快照；
- **回退到节点**是同轮内的重入：给目标节点分配新的 `entry_seq`，其余分支的在途任务与令牌一并作废，`round` 不变（与「退回发起人」是两种语义）；
- 同一主体默认只跑一条流程（重复发起复用已有在途实例）；显式传 `allowMultiple` 可并发多条，主体结论按合取合并（任一驳回即驳回，全部结束才落通过）；
- 主体状态由适配器回写；成功后写 `outcome_synced_at`，失败落 `outcome_sync_error` 并告警，定时任务补偿「未回写或回写失败」的终态实例（覆盖提交后崩溃窗口）。

推进内核与网关语义见 [approval-engine](approval-engine.md)。

## 推进与一致性

- 推进是**队列驱动的令牌流转**：一次推进把若干「进入节点」动作排进队列逐个处理，节点处理器返回后继令牌，替代原先的单路径递归；
- 任务处理用条件 UPDATE 抢占（`status = pending` 才生效），并对 `approval_instance` 行加锁：同一单据的并发处理串行化，避免会签卡死与或签重复推进；重复提交、超时自动决议、升级动作与他人抢先处理只有第一个成功者生效；
- 节点结论：或签先到先得、会签按 `rejectStrategy` 判定（`any` 任一驳回即终止 / `continue` 驳回后继续收集 / `majority` 多数通过、平票驳回），其余任务置 `canceled` 并关闭待办；节点 `commentRequired` 在同意时强制填写意见；
- 推进与记录在事务内完成，通知 / webhook 在事务外发送；启动/重提的 `applyRunning` 与实例创建同事务；
- 审批节点改字段走主体适配器的 `applyPatch`（表单实现为 `reviseFormInstance`，读取与写入都使用同一事务执行器），并记录字段级 changes；
- 审批人查看不受表单数据范围限制，但按其角色字段权限剔除 hidden 字段（详情值、变更对比、时间线 changes 与引用标签一并裁剪）。

## 时限、延时与超时升级

节点 `dueHours` 写入任务截止时间，口径由 `calendar` 决定：`natural` 自然小时，`workday` 按工作日历推进（周末与节假日跳过，日历存系统配置 `approval.work_calendar`，未配置用缺省周一至周五 9:00–18:00）。

工作日历在门户「审批管理 → 工作日历」维护（周末规则、每日工作时段、节假日日期列表），缺省为周一至周五 9:00–18:00；「工作日小时」口径的时限与升级都按它换算。

定时任务每 5 分钟执行五件事：

1. **超时自动决议**：`autoDecide ≠ none` 且到期的任务抢占后自动通过/驳回（记 `auto_approve / auto_reject`，同步完成待办并按该次进入推进）；
2. **延时节点激活**：`delay` 节点到点后消费等待令牌并继续流转；
3. **超时升级**：按节点 `escalation` 链逐级执行（提醒上级 / 转交上级 / 加签上级 / 自动决议），任务上的 `escalation_level` 保证同一级只执行一次；配了升级链的节点不再走 `timeoutAction`，避免两套超时机制同时改同一批任务；
4. **到期催办**：按 `nudgedAt` 幂等（一人一条汇总，6 小时内不重复），挂起中的单据跳过；
5. **补偿与回收**：重试终态回写失败的实例、跨表单编排失败的目标单据创建（`approval_chain_run` 记录尝试次数，超过上限不再自动重试）；终态超过 30 天的实例回收令牌与节点运行态（实例、任务、记录、时间线保留）。

发起侧同样有补偿：审批启动失败时单据保持「已提交」，由同一维护任务扫描「有启用绑定且流程已发布但未进入审批」的表单实例重试，配置修好后自动补上。

## 开放 API

Bearer 令牌鉴权（OAuth2 client credentials 双轨，模型见 [external-access](external-access.md)）：用户令牌以绑定用户身份行事，应用令牌等价系统管理员。全部端点 POST、路径不带参数、返回统一信封；创建支持 `Idempotency-Key`；webhook 走 `externalFetch` 并以接入应用 `client_secret` 做 HMAC 签名。

| 路径 | 令牌 | 说明 |
|---|---|---|
| `/api/user/approval/instances` | 用户 | 创建（发起人固定为令牌用户） |
| `/api/user/approval/instances/query` | 用户 | 我发起的 / 待我审批 |
| `/api/user/approval/instances/detail` | 用户 | 本人可见范围内的详情 |
| `/api/user/approval/instances/withdraw` | 用户 | 撤回本人发起的单据 |
| `/api/user/approval/tasks/query` | 用户 | 我的待办 |
| `/api/user/approval/tasks/action` | 用户 | 处理本人名下的任务（`return` 可带 `targetNodeId` 回退到节点） |
| `/api/user/approval/tasks/action-batch` | 用户 | 批量处理（≤100 条，逐条返回结果） |
| `/api/app/approval/instances` | 应用 | 创建（必须指定 `submitterId` 或 `submitterExternalId`） |
| `/api/app/approval/instances/query` | 应用 | 全量分页查询 |
| `/api/app/approval/instances/detail` | 应用 | 任意单据详情（不限归属） |
| `/api/app/approval/instances/withdraw` | 应用 | 撤回 |
| `/api/app/approval/instances/cancel` | 应用 | 强制终止（必填原因） |
| `/api/app/approval/tasks/all` | 应用 | 全量任务 |
| `/api/app/approval/instances/suspend` | 应用 | 挂起（必填原因） |
| `/api/app/approval/instances/resume` | 应用 | 恢复已挂起的单据 |
| `/api/app/approval/tasks/action` | 应用 | 代办任意任务（记录归属真实审批人） |
| `/api/app/approval/tasks/action-batch` | 应用 | 批量代办 |

用户令牌的归属校验由服务层保证（发起人/审批人/抄送/处理过），且**不允许创建 `subjectType=external` 单据**（外部快照由调用方自述，只信任应用令牌）；应用令牌通过审批记录归属真实审批人、审计记在应用名下；外部审批人的身份（`externalId`）仍须属于该任务的审批人集合。

## 页面

| 路由 | 说明 |
|---|---|
| `/portal/approvals` | 审批中心：待我审批（默认）/ 我发起的 / 抄送我的 / 我已办；待办行带 `taskId` 直达处理条 |
| `/portal/approvals/$instanceId?task=` | 处理页：单据详情、变更对比、流程图、时间线、操作条、节点可写字段 |
| `/portal/manage/approval` | 模板列表（新建 / 发布 / 下架 / 删除） |
| `/portal/manage/approval/$id/design` | 全屏编排器（xyflow 画布 + 节点配置 + AI） |
| `/portal/manage/approval/bindings` | 主体绑定（含「明确不走审批」的关闭绑定） |
| `/portal/manage/approval/instances` | 全量实例（挂起 / 恢复 / 终止） |
| `/portal/manage/approval/comments` | 审批意见模板（增删改 + 启停 + 适用动作） |
| `/portal/manage/approval/chains` | 跨表单编排规则（触发条件 + 目标表单 + 字段映射） |
| `/portal/manage/approval/calendar` | 工作日历（每周休息日、每日工作时段、节假日） |
| `/portal/integrations` | 用户令牌自助管理（开放 API 接入，见 [external-access](external-access.md)） |
| `/portal/instances/$id/edit` | 退回单修改与重新提交（同实例 round+1） |

表单设计器「配置」下拉与表单列表操作列都提供「审批流程」入口，跳转到该表单的绑定配置。填写页为两栏工作台：左侧填写内容，右侧固定「审批流程 + 操作」侧栏（≥1200px 吸顶）。侧栏用节点时间线展示已发布流程与版本，复杂分支可打开完整流程图弹窗；未绑定或流程未发布时同样明确提示，避免提交后才发现没有审批。

同一主体并发多条流程时，「我的数据」详情按实例并列展示每一路审批进度（标题标注流程条数），每条都可跳转审批详情。

处理条下方在「转交出去的任务尚未被处理」时提供「撤回转交」入口（由详情返回的 `myRevocableTransfer` 驱动）。

表单记录详情按主体读取审批摘要（仅对发起人 / 审批人 / 抄送人 / 处理过的人可见），采用与填写页一致的两栏工作台：左侧单据内容，右侧「操作 + 审批进度」侧栏；审批进度按流程节点展示本轮状态（已完成 / 进行中 / 待进入 / 已跳过 / 已驳回）与实际审批人，多出边目标节点标注所属并行分支。未进入审批的提交会明确提示「当前表单没有绑定已发布的审批流程」。审批详情页的「单据详情」按表单 schema 生成带边框的 Descriptions（分组嵌套、子表单逐行，条件显隐与规则赋值复用表单运行时解算），发生变更的字段带「已变更」标记；「变更对比」按字段卡片展示审批前后值。审批中心「待我审批」与「我的待办」同源（`approval_task.status=pending`），只是前者按单据聚合。

审批通知场景（`approval-task` / `approval-cc` / `approval-result` / `approval-nudge`）由审批模块自带预置，启动时经 `ensurePushPolicyPresets()` 登记为 `push_policy`；站内信必达，邮件在渠道启用后按阶梯外发。

## 已知边界

- **不支持多租户隔离**：本项目为单租户架构，审批表没有租户维度；
- **不支持嵌套并行网关**：一个分流网关不能出现在另一个未汇合的分流分支内（lint 直接报错），一层的并行分支足够覆盖绝大多数审批场景；
- **并行分支驳回会终止整实例**：某分支驳回时其余分支的在途任务与令牌一并取消，不做「分支级驳回」；
- **外部抄送收件人只有任务记录**，暂无 webhook / 站内通知；
- **`single` 模式解析出多人时按或签处理**（lint 会给 warn 提示改用 `or`），不是硬报错；
- **批量处理是逐条独立事务**：同一批里部分失败会逐条说明（已被他人处理、缺必填意见等），但不支持批量加签 / 转交；
- **跨表单编排的目标必须是「可创建」的主体**：当前只有表单实例支持创建，新闻与外部单据不能作为编排目标；
- **附件的文件名不在时间线内回显**：时间线按「附件 N」链接到文件读取地址，文件原名由下载响应给出；
- **外部主体改字段只落到审批快照**：外部主体的业务数据由调用方维护，引擎不回写；最新值随终态 webhook 的 `values` 回传，调用方据此更新自己的单据；
- **撤回转交只在对方尚未处理时可用**：转交出去的任务一旦被处理，就按正常审批结果推进，不能再收回。

审批意见模板、批量审批、跨表单编排均已实现；**子流程节点**仍未实现——需要「父实例等待子实例结果」时，用外部审批人节点 + 编排回写实现（见 [approval-engine](approval-engine.md) 的等待型模式）。
