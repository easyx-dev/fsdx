/**
 * @fsdx/ai-chat/react —— 前端 AI 对话工作台（hook + 面板）
 *
 * 逻辑（多会话 / 流式 / 持久化 / 图片附件）与 antd 视图层内聚在本子路径；
 * 依赖 react / antd / @ant-design/icons / dayjs / @tanstack/ai-react（peer 或 dependency），
 * 服务端不得引用本子路径（服务端只用 `./types` 与 `./server`）。
 */

export {
	ChatPanel,
	type ChatPanelCommand,
	type ChatPanelProps,
} from "./ChatPanel";
export {
	ChatPanelMenu,
	type ChatPanelMenuItem,
	type ChatPanelMenuProps,
} from "./Menu";
export { textOfMessage } from "./message-text";
export {
	type AiChatConfig,
	type AiChatController,
	type AiChatMessageMeta,
	type AiChatSendOptions,
	useAiChat,
} from "./use-ai-chat";
