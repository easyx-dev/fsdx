/**
 * 通用 AI 对话面板：历史会话 / 新会话 / 流式消息 / 输入区
 *
 * 领域差异全部走插槽：推荐指令、空态文案、助手正文变换、助手消息附加区域
 * （如候选产物卡片与处置状态）、输入区上方内容。面板本身只认识消息与会话。
 * 颜色一律取 antd token，圆角随全局令牌归零。
 */

import {
	BulbOutlined,
	HistoryOutlined,
	PlusOutlined,
	RobotOutlined,
	SendOutlined,
	StopOutlined,
} from "@ant-design/icons";
import type { UIMessage } from "@tanstack/ai-react";
import {
	Alert,
	Button,
	Popover,
	Space,
	Spin,
	Tooltip,
	Typography,
	theme,
} from "antd";
import {
	type ChangeEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { ChatPanelEmpty } from "./ChatPanelEmpty";
import { ChatPanelSessionList } from "./ChatPanelSessionList";
import { ChatPanelMenu, type ChatPanelMenuItem } from "./Menu";
import { textOfMessage, thinkingOfMessage } from "./message-text";
import type { AiChatController, AiChatMessageMeta } from "./use-ai-chat";

/** 快捷指令：提示词项点击后填入输入框，动作项直接执行（如图片上传） */
export interface ChatPanelCommand {
	key: string;
	label: string;
	description?: string;
	icon?: ReactNode;
	/** 提示词：点击后追加到输入框，便于编辑后发送 */
	prompt?: string;
	/** 直接动作（打开文件选择 / 文件库）；与 prompt 同时存在时优先 onSelect */
	onSelect?: () => void;
}

export interface ChatPanelProps {
	controller: AiChatController;
	/** 头部标题（默认「AI 助手」） */
	title?: string;
	/** 头部图标（默认机器人） */
	icon?: ReactNode;
	/** 空态推荐指令（直接发送） */
	suggestions?: readonly string[];
	emptyTitle?: string;
	emptyHint?: string;
	placeholder?: string;
	/** 头部额外操作（历史/新会话按钮左侧） */
	headerExtra?: ReactNode;
	/** 快捷指令菜单项（+ 按钮与输入 `/`、`、` 唤起） */
	commands?: readonly ChatPanelCommand[];
	/** 输入区上方内容（如选中字段标签） */
	composerExtra?: ReactNode;
	/** 输入区下方左侧操作区（如变更确认模式）；发送按钮固定在其右侧 */
	composerActions?: ReactNode;
	/** 发送前的领域处理（如清空已选上下文）；缺省直接交给 controller.send */
	onSend?: (instruction: string) => void;
	/** 助手正文显示前的变换（如只展示最后一次重试） */
	transformAssistantText?: (text: string) => string;
	/** 助手消息附加区域（候选产物卡片、处置状态等）；流式输出中不渲染 */
	renderAssistantExtra?: (
		message: UIMessage,
		meta: AiChatMessageMeta | undefined,
	) => ReactNode;
	/** 用户消息附加区域（如随消息发送的图片缩略图） */
	renderUserExtra?: (
		message: UIMessage,
		meta: AiChatMessageMeta | undefined,
	) => ReactNode;
}

const identity = (text: string): string => text;

export function ChatPanel(props: ChatPanelProps) {
	const { token } = theme.useToken();
	const { controller } = props;
	const [input, setInput] = useState("");
	const [historyOpen, setHistoryOpen] = useState(false);
	const [commandOpen, setCommandOpen] = useState(false);
	const scrollRef = useRef<HTMLDivElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const commands = props.commands ?? [];
	/** 动作项归「添加」组，提示词项归「快捷指令」组；未显式给图标时用默认灯泡兜底 */
	const commandItems = useMemo<ChatPanelMenuItem[]>(
		() =>
			commands.map((command) => ({
				key: command.key,
				label: command.label,
				description: command.description,
				icon: command.icon ?? <BulbOutlined />,
				group: command.onSelect ? "添加" : "快捷指令",
			})),
		[commands],
	);

	const messages = controller.messages;
	const awaitingFirstToken =
		controller.isLoading && messages.at(-1)?.role === "user";

	// 消息数组在流式期间会持续变长，依赖它即可自动贴底
	useEffect(() => {
		const element = scrollRef.current;
		if (!element) return;
		if (!messages.length && !controller.isLoading && !controller.error) return;
		element.scrollTop = element.scrollHeight;
	}, [messages, controller.isLoading, controller.error]);

	const sendInstruction = (text: string) => {
		(props.onSend ?? controller.send)(text);
	};

	const submit = () => {
		const text = input.trim();
		if (!text || controller.isLoading) return;
		sendInstruction(text);
		setInput("");
	};

	const sendSuggestion = (text: string) => {
		if (controller.isLoading) return;
		sendInstruction(text);
	};

	const canSend = Boolean(input.trim()) && !controller.isLoading;
	const newSessionDisabled = controller.isLoading || messages.length === 0;
	const transformText = props.transformAssistantText ?? identity;

	/** 选择快捷指令：动作项直接执行，提示词项追加到输入框并聚焦 */
	const selectCommand = (command: ChatPanelCommand) => {
		setCommandOpen(false);
		if (command.onSelect) {
			command.onSelect();
			return;
		}
		const prompt = command.prompt;
		if (!prompt) return;
		setInput((previous) => {
			const base = previous.trimEnd();
			return base ? `${base} ${prompt}` : prompt;
		});
		textareaRef.current?.focus();
	};

	/** 输入 `/` 或 `、` 时唤起快捷指令（触发字符不留在输入框） */
	const handleInputChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
		const element = event.target;
		let value = element.value;
		if (commands.length > 0) {
			const lastChar = value.at(-1);
			if (lastChar === "/" || lastChar === "、") {
				value = value.slice(0, -1);
				setCommandOpen(true);
			}
		}
		setInput(value);
		element.style.height = "auto";
		element.style.height = `${Math.min(element.scrollHeight, 120)}px`;
	};

	const openHistory = (open: boolean) => {
		setHistoryOpen(open);
		if (open) void controller.refreshSessions();
	};

	return (
		<div
			data-testid="ai-chat-panel"
			style={{
				height: "100%",
				minHeight: 0,
				display: "flex",
				flexDirection: "column",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					padding: "10px 16px",
					borderBottom: `1px solid ${token.colorBorderSecondary}`,
					flexShrink: 0,
				}}
			>
				<Space size={6}>
					{props.icon ?? (
						<RobotOutlined style={{ color: token.colorPrimary }} />
					)}
					<Typography.Text strong>{props.title ?? "AI 助手"}</Typography.Text>
				</Space>
				<Space size={4}>
					{props.headerExtra}
					<Popover
						open={historyOpen}
						onOpenChange={openHistory}
						trigger="click"
						placement="bottomRight"
						content={
							<ChatPanelSessionList
								sessions={controller.sessions}
								currentSessionId={controller.currentSessionId}
								loading={controller.sessionsLoading}
								onPick={(sessionId) => {
									setHistoryOpen(false);
									void controller.selectSession(sessionId);
								}}
								onDelete={(sessionId) =>
									void controller.deleteSession(sessionId)
								}
							/>
						}
					>
						<Button
							type="text"
							size="small"
							icon={<HistoryOutlined />}
							data-testid="ai-chat-history"
						>
							历史
						</Button>
					</Popover>
					<Button
						type="text"
						size="small"
						icon={<PlusOutlined />}
						disabled={newSessionDisabled}
						onClick={() => void controller.startNewSession()}
						data-testid="ai-chat-new-session"
					>
						新会话
					</Button>
				</Space>
			</div>

			<div
				ref={scrollRef}
				data-testid="ai-chat-messages"
				style={{
					flex: 1,
					minHeight: 0,
					overflowY: "auto",
					padding: 16,
					display: "flex",
					flexDirection: "column",
					gap: 12,
				}}
			>
				{controller.hydrating ? (
					<div style={{ textAlign: "center", paddingTop: 40 }}>
						<Spin size="small" />
					</div>
				) : messages.length === 0 ? (
					<ChatPanelEmpty
						icon={props.icon}
						title={props.emptyTitle ?? "AI 助手"}
						hint={props.emptyHint}
						suggestions={props.suggestions ?? []}
						onPick={sendSuggestion}
					/>
				) : (
					messages.map((message) => {
						if (message.role === "user") {
							return (
								<div
									key={message.id}
									style={{ display: "flex", justifyContent: "flex-end" }}
								>
									<div
										style={{
											maxWidth: "88%",
											padding: "8px 10px",
											background: token.colorFillSecondary,
											whiteSpace: "pre-wrap",
											fontSize: 13,
											lineHeight: 1.6,
										}}
									>
										{props.renderUserExtra?.(
											message,
											controller.messageMeta[message.id],
										)}
										{textOfMessage(message)}
									</div>
								</div>
							);
						}

						const streaming =
							controller.isLoading && messages.at(-1)?.id === message.id;
						const thinking = thinkingOfMessage(message);
						return (
							<div key={message.id} style={{ display: "flex" }}>
								<div
									style={{
										maxWidth: "100%",
										width: "100%",
										padding: "8px 0",
										fontSize: 13,
										lineHeight: 1.6,
									}}
								>
									{thinking && <ThinkingBlock content={thinking} />}
									<Typography.Paragraph
										style={{ margin: 0, whiteSpace: "pre-wrap" }}
									>
										{transformText(textOfMessage(message))}
										{streaming && (
											<Typography.Text type="secondary">▍</Typography.Text>
										)}
									</Typography.Paragraph>
									{!streaming &&
										props.renderAssistantExtra?.(
											message,
											controller.messageMeta[message.id],
										)}
								</div>
							</div>
						);
					})
				)}

				{awaitingFirstToken && (
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<Spin size="small" />
						<Typography.Text type="secondary" style={{ fontSize: 12 }}>
							请求中…
						</Typography.Text>
					</div>
				)}

				{controller.error && (
					<Alert showIcon type="error" message={controller.error} />
				)}
			</div>

			<div
				data-testid="ai-chat-composer"
				style={{
					position: "relative",
					padding: 12,
					flexShrink: 0,
				}}
			>
				{props.composerExtra && (
					<div style={{ marginBottom: 8 }}>{props.composerExtra}</div>
				)}
				<textarea
					ref={textareaRef}
					value={input}
					placeholder={
						props.placeholder ?? "描述你的需求，例如：帮我创建一个采购申请表单"
					}
					disabled={!controller.canUse}
					onChange={handleInputChange}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.shiftKey) return;
						// 中文输入法候选阶段按 Enter 是确认候选，不是发送
						if (event.nativeEvent.isComposing) return;
						event.preventDefault();
						submit();
					}}
					style={{
						width: "100%",
						minHeight: 64,
						maxHeight: 120,
						resize: "none",
						padding: "8px 10px",
						fontSize: 13,
						lineHeight: 1.6,
						color: token.colorText,
						background: token.colorBgContainer,
						border: `1px solid ${token.colorBorder}`,
						outline: "none",
						fontFamily: "inherit",
					}}
				/>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						marginTop: 8,
						gap: 8,
					}}
				>
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: 8,
							minWidth: 0,
						}}
					>
						{commands.length > 0 && (
							<Button
								type="text"
								size="small"
								icon={<PlusOutlined />}
								aria-label="快捷指令"
								data-testid="ai-chat-commands"
								onPointerDown={(event) => event.stopPropagation()}
								onClick={() => setCommandOpen((open) => !open)}
							/>
						)}
						{props.composerActions}
					</div>
					<Tooltip
						title={
							controller.isLoading
								? "停止生成"
								: "发送（Enter）；Shift+Enter 换行"
						}
					>
						<span style={{ display: "inline-flex", flexShrink: 0 }}>
							{controller.isLoading ? (
								<Button
									size="small"
									danger
									type="primary"
									icon={<StopOutlined />}
									aria-label="停止"
									onClick={controller.stop}
								/>
							) : (
								<Button
									size="small"
									type="primary"
									icon={<SendOutlined />}
									aria-label="发送"
									disabled={!canSend || !controller.canUse}
									onClick={submit}
								/>
							)}
						</span>
					</Tooltip>
				</div>
				<ChatPanelMenu
					open={commandOpen}
					items={commandItems}
					offsetX={12}
					offsetY={-6}
					stretch
					onSelect={(key) => {
						const command = commands.find((item) => item.key === key);
						if (command) selectCommand(command);
					}}
					onClose={() => setCommandOpen(false)}
					footer="输入 / 或 、 也可唤起"
				/>
			</div>
		</div>
	);
}

/** 思考过程折叠块：默认展开，流式中实时增长；超过最大高度后内部滚动并自动贴底 */
function ThinkingBlock(props: { content: string }) {
	const { token } = theme.useToken();
	const [open, setOpen] = useState(true);
	const bodyRef = useRef<HTMLDivElement | null>(null);
	/** 用户是否仍停在底部（上翻查看时不打断，回到底部后恢复跟随） */
	const stickRef = useRef(true);

	// 内容增长时自动贴底（props.content 仅作为「DOM 已更新」的触发源，高度读取走 DOM）
	// biome-ignore lint/correctness/useExhaustiveDependencies: props.content 仅作为触发源
	useEffect(() => {
		const element = bodyRef.current;
		if (!element || !open) return;
		if (stickRef.current) element.scrollTop = element.scrollHeight;
	}, [props.content, open]);

	// 展开时重新贴底
	useEffect(() => {
		if (!open) return;
		stickRef.current = true;
		const element = bodyRef.current;
		if (element) element.scrollTop = element.scrollHeight;
	}, [open]);

	return (
		<div style={{ marginBottom: 6 }}>
			<Button
				type="text"
				size="small"
				onClick={() => setOpen((value) => !value)}
				style={{
					padding: 0,
					height: "auto",
					fontSize: 12,
					color: token.colorTextSecondary,
				}}
			>
				{open ? "收起思考" : "展开思考"}
			</Button>
			{open && (
				<div
					ref={bodyRef}
					data-testid="ai-chat-thinking"
					onScroll={() => {
						const element = bodyRef.current;
						if (!element) return;
						stickRef.current =
							element.scrollHeight - element.scrollTop - element.clientHeight <
							24;
					}}
					style={{
						marginTop: 2,
						padding: "6px 8px",
						background: token.colorFillQuaternary,
						maxHeight: 200,
						overflowY: "auto",
						fontSize: 12,
						lineHeight: 1.7,
						color: token.colorTextSecondary,
						whiteSpace: "pre-wrap",
					}}
				>
					{props.content}
				</div>
			)}
		</div>
	);
}
