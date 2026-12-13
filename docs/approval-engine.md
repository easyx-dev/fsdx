# 审批引擎：令牌模型与网关语义

> 定位：平台机制类 · 人类阅读
> 单一事实来源：`packages/approval/src/schema/engine.ts`（推进内核）、`app/src/services/approval/approval-{engine,token}.server.ts`（服务端推进与令牌读写）
> 引用关系：← 被 [AGENTS.md](../AGENTS.md)「表单引擎/审批」与 [approval-system](approval-system.md) 引用；→ 引用代码单一事实来源
> 更新触发：令牌 / 网关 / 汇合 / 回退语义变更时

规则本体见 [AGENTS.md](../AGENTS.md) 与 `.agents/skills/`，系统总览见 [approval-system](approval-system.md)。

- 纯函数内核：`packages/approval/src/schema/engine.ts`
- 服务端推进：`app/src/services/approval/approval-engine.server.ts`
- 令牌读写：`app/src/services/approval/approval-token.server.ts`
- 表定义：`app/src/db/schema/approval-token.ts`（另有 `approval.ts`、`approval-chain.ts`）

## 为什么是令牌

单路径推进（实例上一个 `current_node_id`）无法表达两件事：

1. **并行分支**：同一时刻流程停在多个节点上，一个字段装不下；
2. **回退重入**：同一节点在同一轮里被第二次进入，需要区分「第几次」才能正确生成任务与判断会签进度。

令牌把「流程执行到达的位置」变成一等对象：实例拥有若干枚令牌，推进就是把令牌从一个节点挪到下一个节点。

## 令牌与激活

`approval_token` 一行 = 一枚令牌：

| 列 | 含义 |
|---|---|
| `node_id` / `entry_seq` | 所在节点与该节点本轮第几次进入 |
| `state` | `waiting`（停在节点等待）/ `consumed`（节点已完成、后继已生成）/ `cancelled` |
| `split_group_id` | 所属并行分支组 `${splitNodeId}#${entrySeq}`，主链路为空 |
| `due_at` | 延时节点的等待截止 |
| `parent_token_id` | 来源令牌（回溯分支与回退路径） |

「节点的一次激活」= `(node_id, entry_seq)`：`approval_node_run`、`approval_task`、`approval_record` 都按这两列分区，因此回退重入不会污染历史，时间线与进度能区分「第几次到达这个节点」。

## 推进循环

```text
runEngine(session, seeds)：
  queue ← seeds
  while queue 非空：
    seed ← 出队
    进入节点 → 节点处理器 → 返回后继种子（可能 0 条、1 条或多条）
  队列耗尽后：写入求值异常记录；无 waiting 令牌则实例收尾
```

节点处理器按类型分派：

| 节点 | 行为 |
|---|---|
| `start` | 消费令牌，产生 1 枚后继 |
| `approve` | 解析审批人 → 建任务与待办 → 令牌 `waiting` 停住（节点完成后由 `finalizeNode` 消费并继续） |
| `cc` | 建已完成的抄送任务 + 通知 → 透传 |
| `auto` | 条件命中记 `auto_approve` 并透传，否则记 `skip` 并透传 |
| `delay` | 令牌 `waiting` 且带 `dueAt`，到点由定时任务激活 |
| `gateway` | 分流扇出 / 汇合收齐（见下） |
| `end` | 消费令牌；实例是否结束由「是否还有 waiting 令牌」决定 |

分支各自走到 `end` 是正常的：`end` 只消费自己那枚令牌，实例在最后一枚令牌走完时收尾。**驳回**例外——驳回即终止整实例并取消其余分支。

## 网关：显式配对 + 死路径消除

- 节点 `kind: "gateway"` 带 `mode`（`parallel` / `inclusive` / `exclusive`）与 `direction`（`split` / `join`）；
- 一对分流与汇合节点通过 **`pairId` 显式配对**（两侧取相同值），lint 校验：一个 `pairId` 恰好一个分流与一个汇合、两侧模式一致、汇合在分流下游可达；
- 分流时给每个后继令牌打上 `split_group_id = ${splitNodeId}#${entrySeq}`，其后继一路继承该组标识；
- **扇出规则**：`parallel` 取全部出边（忽略条件）；`inclusive` 取条件命中的出边；`exclusive` 只取首个命中的一条；
- **汇合触发**：该组令牌全部抵达汇合节点，或已在别处结束/取消（死路径）时放行。判定是纯函数 `decideJoin`：
  - `waiting` 且不在汇合节点 = 分支仍在处理 → 必须等待；
  - 抵达汇合（`waiting` 且在汇合节点）或已消亡（`consumed` / `cancelled`）→ 不阻塞；
  - 放行后消费已抵达的那批令牌，并以 `split_group_id = null` 继续主链路。

死路径不需要额外记账：条件过滤掉的分支根本不产生令牌，分支中途走到 `end` 的令牌状态变为 `consumed`，两种情况都自然满足「不需要再等」的条件。

**嵌套限制**：一个分流网关不能出现在另一个未汇合的分流分支里（lint 报 `nested_parallel_split` 错误）。单层分组即可覆盖实际审批场景，嵌套会让外层汇合的归属判定产生歧义。

## 回退重入

审批节点的 `returnTargets` 声明「允许回退到哪些上游节点」。处理任务时带 `targetNodeId`：

1. 校验目标存在且在该节点的 `returnTargets` 内；
2. 记 `return_to` 记录（`node_id` 是当前节点，`target_node_id` 是回退目标）；
3. 取消实例本轮全部在途任务与等待令牌（回退是「重走」，残留分支必须清掉）；
4. 从目标节点进入 —— `nextEntrySeq` 给出新的 `entry_seq`，该节点再次生成任务。

`round` 保持不变：`round` 只服务于「整单重提」（退回发起人后重新提交，从开始节点重走）。两种语义分开后，进度与时间线能同时表达「第几轮」与「本轮第几次进入同一节点」。

## 跨表单编排

`approval_chain` 描述「源单据到达某终态后，按字段映射创建目标单据并发起审批」：

- 触发挂在终态回写成功之后，**适配器仍只负责本主体**，编排属于业务编排层；
- 源主体匹配同时认两种口径：配置的表单定义 id，或直接是单据 id；
- 幂等锚点是 `approval_chain_run` 的 `(source_instance_id, chain_id)` 唯一键：一行兼「已执行」标记、运行记录与重试队列；
- 目标单据由目标主体适配器的 `createSubject` 创建（表单实现走表单引擎的提交入口，与手工提交同构），创建失败不影响源单据。

**等待型模式**（父实例等待子实例结果，替代子流程节点）：

1. 父流程用外部审批人节点（`approver: [{ type: "external" }]`）挂起，等待外部确认；
2. 子流程结束时，由编排层或外部系统调用开放 API 的任务处理端点，把父实例上的外部任务置为通过；
3. 父流程继续流转。

这样父实例的「等待」是普通任务等待，不需要引入父子实例关联与结果传播语义。

## 一致性

- 实例行锁（`for update`）+ 任务条件更新抢占，保证同单据并发处理串行化；
- 延时激活、超时决议、升级动作都以「条件更新抢占」的方式保证只执行一次（令牌 `waiting`、任务 `pending`、`escalation_level` 三重判据）；
- 站内信在推进事务内落库，外部渠道（邮件等）在提交后外发，因此崩溃窗口内也不会出现「流程已推进但用户看不到待办」；
- webhook 载荷带稳定 `eventId`（任务事件用 taskId，终态事件用 `实例:结果:轮次`）并回写请求头，接入方据此去重。
