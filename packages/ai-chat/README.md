# @fsdx/ai-chat

通用 AI 对话工作台：多会话（历史 / 新建 / 删除）、流式消息、图片附件、领域插槽，以及服务端「模型流 → AG-UI SSE」的编排骨架。传输直接复用 `@tanstack/ai`（客户端 `fetchServerSentEvents`，服务端 `toServerSentEventsResponse`），不手写 SSE 解析与事件映射。逻辑与 antd 视图内聚在本包（`./react` 直接提供 `useAiChat` + `ChatPanel`），不依赖 `@fsdx/ui-*` 组件库。表单设计器的 AI 面板是首个消费方，审批模板 AI 生成等场景可直接复用。

## 定位与边界

| 维度 | 说明 |
|------|------|
| 定位 | 与业务无关的 AI 对话基建：会话契约 + 控制器 + antd 面板 + AG-UI 流式骨架 |
| 不负责 | 领域 prompt、产物协议（表单补丁 / 审批模板）、产物校验与应用；由宿主通过回调与插槽注入 |
| 环境 | `./types`、`./server` 零 React / 零框架；`./react` 依赖 react + antd + `@ant-design/icons` + dayjs + `@tanstack/ai-react` |
| 依赖方向 | 服务端只允许引 `./types` 与 `./server`；`./react` 仅客户端引用 |

包边界由 `src/__tests__/boundary.test.ts` 机械守门：全包禁止 `@fsdx/ui-*` 与 `#/`；零框架子路径（`types` / `server`）另禁 React / antd / dayjs / TanStack AI React 包（`@tanstack/ai` 服务端 SDK 允许）。

## subpath 导出

| subpath | 内容 | 关键导出 |
|---------|------|----------|
| `@fsdx/ai-chat/types` | 纯类型（服务端与 DB schema 可引） | `AiChatMessage`、`AiChatImageInput`、`AiChatAttachment`、`AiChatSessionSummary`、`AiChatSessionStore` |
| `@fsdx/ai-chat/server` | 服务端流式响应骨架（AG-UI） | `createAiChatStreamResponse`、`readAiChatStreamRequest` |
| `@fsdx/ai-chat/react` | 前端工作台（hook + antd 面板） | `useAiChat`、`ChatPanel`、`textOfMessage`、`AiChatController`、`AiChatConfig` |

## 协议

- 端点收 AG-UI `RunAgentInput`（`{ threadId, runId, messages, forwardedProps }`），返回 AG-UI SSE（`data: {type:...}`，事件类型见 `@tanstack/ai` 的 `EventType`）。
- 客户端用 `fetchServerSentEvents(endpoint, () => ({ body }))` 直连：`body` 在每轮 connect 时求值，领域快照始终是当前值。
- 服务端只负责领域语义：`prepare` 组装系统提示与校验器，`runModel` 注入模型流；多轮校验回灌的输出合并为同一条助手消息（同一 `messageId`），结束补 `RUN_FINISHED`，失败补 `RUN_ERROR`。

## 消息模型

```ts
interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;                       // 原文（可含领域产物块）
  meta?: Record<string, AiChatJsonValue>; // 领域附加数据（如补丁处置状态、图片附件）
}
```

- 会话附加状态不占用固定字段：领域在 `meta` 里放自己的键，由面板插槽自行解释。
- 思考内容持久化在助手消息的 `meta.thinking`（加载历史时还原为 thinking part），与正文分开存取；领域更新 `meta` 时应合并既有键，避免覆盖思考与附件。
- 图片：`send(instruction, { attachments })` 把附件放进本轮请求体 `forwardedProps.attachments`；服务端骨架把它升格为多模态 content parts 交给模型（`data URL → base64`），同时把附件（不含 base64）写入最后一条用户消息的 `meta.attachments`，供气泡回看与历史会话恢复。

## 宿主接入

1. **会话存取**：实现 `AiChatSessionStore`（最近会话 / 列表 / 按 id 加载 / 整份保存 / 删除），可走本地存储、Server Function 或内存实现。
2. **前端**：`useAiChat({ canUse, endpoint, scopeId, systemPrompt, ...store, buildRequestExtras })` 拿到控制器，交给 `ChatPanel`；领域产物用 `renderAssistantExtra` / `renderUserExtra` / `composerExtra` 插槽渲染，自动应用等副作用用 `onAssistantFinished` 回调。
3. **服务端**：`readAiChatStreamRequest(requestBody)` 解析 AG-UI 请求；`createAiChatStreamResponse({ input, messages, prepare, runModel, sanitizeAssistantText })`，`runModel` 返回 `chat()` 的事件流（如 app 的 `streamAiChat`）。端点可以是 Server Route 或 Server Function。

## 使用约束

- `scopeId`（如表单 id）变化才重载会话；宿主回调请保持引用稳定或经 ref 传入。
- 切换会话 / 新建会话前控制器会先落库当前对话，因此「新会话」不会丢内容。
- 流式输出中禁止切换 / 新建 / 删除，控制器内部已做拦截。
- 服务端清洗助手历史（`sanitizeAssistantText`）：产物块不进入模型上下文，但持久化原文保留给 UI 解析。
- 面板样式全部使用 antd token，不写 Tailwind 类名（宿主无需补 `@source`）。

## 相关文档

- [@fsdx/form-engine](../form-engine/README.md)（首个消费方：表单设计器 AI 面板）
- [@fsdx/ui-spa](../ui-spa/README.md) / [@fsdx/ui-ssr](../ui-ssr/README.md)
- [AGENTS.md](../../AGENTS.md)（包边界约定）
