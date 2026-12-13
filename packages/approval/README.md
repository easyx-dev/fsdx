# @fsdx/approval

通用审批引擎：与业务主体解耦的流程定义、推进与可视化编排/展示。

## 定位与边界

- 审批不是表单的子功能：任何主体（表单实例、新闻、外部系统）都能绑定一条流程；
- 包内只放**纯逻辑与视图**（DSL、lint、推进、diff、AI 契约、xyflow 编排器、antd 运行期视图）；
- 数据库表、审批人解析、适配器实现、开放 API 与权限守卫都在宿主 `app/`（见 `src/services/approval/`）；
- `schema` / `ai` 桶零 React / antd / 图编辑库依赖，由 `src/__tests__/boundary.test.ts` 机械守门。

## subpath 导出

| subpath | 内容 | 关键导出 |
|---|---|---|
| `@fsdx/approval/schema` | 图 DSL、校验、推进与 diff | `ApprovalFlowConfig`、`parseApprovalFlow`、`validateFlow`、`summarizeFlowNodes`、`listUpstreamNodes`、`selectNextEdge(s)`、`decideNodeOutcome`、`decideJoin`、`describeFlowNode`、`diffFlowValues`、`autoLayoutFlow` |
| `@fsdx/approval/ai` | AI 补丁协议与提示词 | `applyFlowOperations`、`extractFlowPatch`、`buildApprovalChatSystemPrompt` |
| `@fsdx/approval/antd` | 运行期视图（SSR 安全） | `ApprovalDetailSections`、`ApprovalChangeDiff`、`ApprovalTimeline`、`ApprovalActionBar`、`ApprovalStatusTag`、`ApprovalBatchResult` |
| `@fsdx/approval/designer` | 可视化编排（xyflow） | `ApprovalDesigner`、`ApprovalFlowGraph`、`toCanvasGraph`、`NodeInspector`、`EdgeInspector`、`EdgeFields`、`ApproverEditor`、`useApprovalDesigner` |

## 流程模型

- `nodes + edges` 图模型，节点位置写回 DSL（刷新丢不掉）；
- 节点类型：`start` / `approve` / `cc` / `auto` / `gateway` / `delay` / `end`；
- 审批模式：`single` 单人、`or` 或签（先到先得）、`all` 会签；
- 会签驳回策略 `rejectStrategy`：`any` 任一驳回即终止（缺省）、`continue` 驳回后继续收集意见、`majority` 多数通过（平票驳回）；
- 连线条件与表单联动共用同一套表达式（`@fsdx/lib/expression`），按 `priority` 取第一条命中，`isDefault` 兜底；
- **网关**：`mode`（`parallel` 全部分支 / `inclusive` 条件命中的分支 / `exclusive` 首个命中分支）× `direction`（`split` / `join`）。分流与汇合靠 `pairId` 显式配对，汇合收齐同组令牌后放行；不支持嵌套并行网关（lint 报错）。画布上同一配对组的连线同色、汇合入边为虚线，选中网关时该组连线高亮；
- **延时**：`delay` 节点按 `hours` 或 `until` 表达式等待，`calendar` 可选自然小时 / 工作日小时；
- **回退**：审批节点用 `returnTargets` 声明允许回退到的上游节点，回退在同轮内以新的 `entrySeq` 重入。

## 审批人规则

`user` / `role` / `dept_leader` / `submitter_leader` / `field` / `submitter` / `external`。
同一节点可叠加多条规则（并集），每条规则可带 `condition`（命中才参与解析）；解析为空按流程 `emptyApproverPolicy`（`skip` / `error`）处理；
审批人恰为发起人时按节点 `selfPolicy` 自动通过 / 保留 / 跳过。

## 动作与限制

- 处理动作：同意 / 驳回 / 退回发起人 / 回退到节点（`returnTargets` 内的上游节点）/ 转交 / 撤回转交 / 加签；
- 加签不限于会签节点：给节点追加审批人后，按该节点自身的模式参与结论计算；
- 撤回转交要求「转交出去的任务还没被处理」，收回后原任务恢复为待处理。

## 超时与升级

节点 `dueHours` + `timeoutAction`（到期自动通过 / 驳回）；需要逐级升级时用 `escalation` 链：
每级给出 `afterHours` 与动作（`notify` 提醒 / `transfer` 转交 / `add_sign` 加签 / `auto_approve` / `auto_reject`）。
配了升级链的节点由升级任务接管，不再执行 `timeoutAction`。

## 变更对比

`diffFlowValues(fields, before, after)` 产出字段级 `added / removed / changed`；
宿主在实例上维护「本轮基线快照 + 当前快照」，每条审批记录另存本次动作的 changes，
因此页面同时能看到「本轮总变更」「逐步变更」「重提差异」三层。

## 宿主接入

1. 注册主体适配器（`registerApprovalSubjectAdapter`）：描述主体、字段取值、节点可写字段回写、终态回写；
2. 提供 `ApprovalDirectory`（用户 / 角色 / 部门检索）与 AI 会话存取；
3. `designer` 子路径必须 `ClientOnly + 动态 import` 挂载（内部有画布样式与浏览器 API）；
4. 保存/发布由宿主回调注入，包内只做校验与阻断判断。

## 相关文档

- 系统总览、状态模型与开放 API：`docs/approval-system.md`
- 令牌模型、网关语义、死路径与回退重入：`docs/approval-engine.md`
