/**
 * AI 对话调试台：通用对话工作台 + 图片消息 + 变更确认模式
 *
 * 演示三件事：多会话（历史/新建，存内存）、随消息发送图片（上传文件存储后随请求多模态）、
 * AI 变更的两种审批模式（变更前确认 / 自动确认）。不写业务表，刷新页面即重置。
 */
import {
	BulbOutlined,
	CloseOutlined,
	DownOutlined,
	FolderOpenOutlined,
	PictureOutlined,
	SafetyCertificateOutlined,
	ThunderboltOutlined,
} from "@ant-design/icons";
import {
	type AiChatController,
	ChatPanel,
	type ChatPanelCommand,
	ChatPanelMenu,
	textOfMessage,
	useAiChat,
} from "@fsdx/ai-chat/react";
import { message as antdMessage } from "@fsdx/ui-spa/antd-static";
import { SelectFileModal } from "@fsdx/ui-spa/upload";
import { createFileRoute } from "@tanstack/react-router";
import { Alert, Button, Card, Space, Tag, Typography, theme } from "antd";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import { AdminPageContent, useAdminAuth } from "#/client/components/admin";
import {
	fetchFiles,
	readUrl,
	uploadFile,
} from "#/client/components/admin/forms/upload/file-adapter";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	applyDemoOperations,
	createMemorySessionStore,
	type DemoOperation,
	extractDemoPatch,
	fileIdToImageInput,
	readAttachments,
	stripDemoPatch,
} from "./-mods/ai-chat.model";

export const Route = createFileRoute("/admin/_admin/demo/ai-chat")({
	component: AiChatDemoPage,
});

/** 演示系统提示：要求模型在正文末尾附加唯一一个 JSON 变更块 */
const SYSTEM_PROMPT = `你是「AI 对话调试台」的助手，回答简洁并使用简体中文。
当用户要求修改演示数据时，在正文末尾附加一个 \`\`\`json 变更块（只输出一个块）：
{"operations":[{"op":"set","key":"字段名","label":"展示名","value":"值"}]}
每个操作按 key 覆盖一条演示数据，不要输出其它 JSON。`;

const SUGGESTIONS = [
	"生成一个差旅报销审批模板的标题与说明",
	"把金额上限改为 5000",
	"新增负责人字段并说明用途",
];

/** 自定义快捷指令（提示词）：选择后追加到输入框，可编辑再发送 */
const COMMAND_PROMPTS = [
	{
		key: "template",
		label: "差旅报销模板",
		description: "生成审批模板标题与说明",
		prompt: "生成一个差旅报销审批模板的标题与说明",
	},
	{
		key: "limit",
		label: "金额上限 5000",
		description: "把金额上限改为 5000",
		prompt: "把金额上限改为 5000",
	},
	{
		key: "owner",
		label: "新增负责人字段",
		description: "新增负责人字段并说明用途",
		prompt: "新增负责人字段并说明用途",
	},
];

type ApplyMode = "confirm" | "auto";

/** 确认方式偏好（前端本地缓存，刷新页面后保持上次选择） */
const AI_APPLY_MODE_STORAGE_KEY = "admin-demo-ai-apply-mode";

function readStoredApplyMode(fallback: ApplyMode): ApplyMode {
	try {
		if (typeof window === "undefined") return fallback;
		const value = window.localStorage.getItem(AI_APPLY_MODE_STORAGE_KEY);
		return value === "auto" || value === "confirm" ? value : fallback;
	} catch {
		// 隐私模式等不可读场景回落到默认值
		return fallback;
	}
}

function writeStoredApplyMode(mode: ApplyMode): void {
	try {
		if (typeof window === "undefined") return;
		window.localStorage.setItem(AI_APPLY_MODE_STORAGE_KEY, mode);
	} catch {
		// 不可写场景忽略：偏好不持久化不影响功能
	}
}

function AiChatDemoPage() {
	const { token } = theme.useToken();
	const { hasPermission } = useAdminAuth();
	const canUse = hasPermission(ADMIN_PERMISSIONS.AI_CHAT);

	const store = useMemo(() => createMemorySessionStore(), []);
	const [mode, setMode] = useState<ApplyMode>(() =>
		readStoredApplyMode("confirm"),
	);
	const modeRef = useRef<ApplyMode>(mode);
	modeRef.current = mode;
	const changeMode = (next: ApplyMode) => {
		setMode(next);
		writeStoredApplyMode(next);
	};
	const [modeMenuOpen, setModeMenuOpen] = useState(false);
	const [applied, setApplied] = useState<Record<string, DemoOperation>>({});
	const [pendingFiles, setPendingFiles] = useState<string[]>([]);
	const [libraryOpen, setLibraryOpen] = useState(false);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const controllerRef = useRef<AiChatController | null>(null);

	/** 上传本地文件到文件存储，成功项追加为待发送附件 */
	const addFiles = async (files: File[]) => {
		const uploaded = await Promise.all(
			// callSfn 已统一提示上传错误，这里仅跳过失败项
			files.map((file) => uploadFile(file, true).catch(() => null)),
		);
		const ids = uploaded.flatMap((info) => (info ? [info.id] : []));
		if (ids.length > 0) {
			setPendingFiles((previous) => [...previous, ...ids]);
		}
	};

	const handleFilePicker = (event: ChangeEvent<HTMLInputElement>) => {
		const files = Array.from(event.target.files ?? []);
		event.target.value = "";
		if (files.length > 0) void addFiles(files);
	};

	/** 快捷指令：图片上传 / 文件库选择为动作项，其余为提示词项 */
	const commands = useMemo<ChatPanelCommand[]>(
		() => [
			{
				key: "upload",
				label: "图片上传",
				description: "上传本地图片并随消息发送",
				icon: <PictureOutlined />,
				onSelect: () => fileInputRef.current?.click(),
			},
			{
				key: "library",
				label: "从图片库选择",
				description: "从文件库挑选已有图片",
				icon: <FolderOpenOutlined />,
				onSelect: () => setLibraryOpen(true),
			},
			...COMMAND_PROMPTS.map((item) => ({
				...item,
				icon: <BulbOutlined />,
			})),
		],
		[],
	);

	const controller = useAiChat({
		canUse,
		endpoint: "/api/ai-chat-stream",
		scopeId: "admin-demo-ai-chat",
		getLatestSession: store.getLatestSession,
		listSessions: store.listSessions,
		loadSession: store.loadSession,
		saveSession: store.saveSession,
		deleteSession: store.deleteSession,
		systemPrompt: SYSTEM_PROMPT,
		onAssistantFinished: (message) => {
			if (modeRef.current !== "auto") return;
			const parsed = extractDemoPatch(textOfMessage(message));
			if (!parsed.ok) return;
			if (controllerRef.current?.messageMeta[message.id]?.status) return;
			const current = controllerRef.current?.messageMeta[message.id];
			controllerRef.current?.updateMessageMeta(message.id, {
				...current,
				status: "applied",
			});
			setApplied((previous) =>
				applyDemoOperations(previous, parsed.operations),
			);
		},
	});
	controllerRef.current = controller;

	const applyCandidate = (
		messageId: string,
		operations: readonly DemoOperation[],
	) => {
		if (controller.messageMeta[messageId]?.status === "applied") return;
		controller.updateMessageMeta(messageId, {
			...(controller.messageMeta[messageId] ?? {}),
			status: "applied",
		});
		setApplied((previous) => applyDemoOperations(previous, operations));
	};

	const sendWithAttachments = (instruction: string) => {
		const fileIds = pendingFiles;
		if (fileIds.length === 0) {
			controller.send(instruction);
			return;
		}
		void (async () => {
			try {
				const attachments = await Promise.all(
					fileIds.map((fileId) => fileIdToImageInput(fileId)),
				);
				controller.send(instruction, { attachments });
				setPendingFiles([]);
			} catch {
				antdMessage.error("读取图片失败，已按纯文本发送");
				controller.send(instruction);
			}
		})();
	};

	const appliedEntries = Object.entries(applied);

	return (
		<AdminPageContent
			title="AI 对话调试台"
			description="演示通用 AI 对话工作台：多会话、图片消息、变更前确认/自动确认"
		>
			{!canUse && (
				<Alert
					showIcon
					type="warning"
					style={{ marginBottom: 12 }}
					message="当前账号没有 AI 对话权限（ai:chat），输入区将置灰"
				/>
			)}
			<div
				style={{
					display: "flex",
					gap: 16,
					height: "calc(100vh - 200px)",
					minHeight: 560,
				}}
			>
				<div
					style={{
						flex: 1,
						minWidth: 0,
						display: "flex",
						flexDirection: "column",
						border: `1px solid ${token.colorBorderSecondary}`,
						background: token.colorBgContainer,
					}}
				>
					<ChatPanel
						controller={controller}
						title="AI 助手"
						suggestions={SUGGESTIONS}
						commands={commands}
						emptyTitle="AI 对话调试台"
						emptyHint="发消息、贴图片，试试切换「变更前确认 / 自动确认」观察变更落点。"
						placeholder="描述要生成或修改的内容，例如：把金额上限改为 5000"
						transformAssistantText={stripDemoPatch}
						onSend={sendWithAttachments}
						composerExtra={
							pendingFiles.length > 0 && (
								<div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
									{pendingFiles.map((fileId) => (
										<div key={fileId} style={{ position: "relative" }}>
											<img
												src={readUrl(fileId)}
												alt="待发送图片"
												style={{
													width: 48,
													height: 48,
													objectFit: "cover",
													border: `1px solid ${token.colorBorderSecondary}`,
												}}
											/>
											<Button
												type="text"
												size="small"
												icon={<CloseOutlined />}
												aria-label="移除图片"
												style={{
													position: "absolute",
													top: -6,
													right: -6,
													background: token.colorFillSecondary,
													width: 16,
													height: 16,
													minWidth: 16,
													padding: 0,
													fontSize: 10,
												}}
												onClick={() =>
													setPendingFiles((previous) =>
														previous.filter((item) => item !== fileId),
													)
												}
											/>
										</div>
									))}
								</div>
							)
						}
						composerActions={
							<div style={{ position: "relative" }}>
								<Button
									size="small"
									data-testid="ai-chat-mode-toggle"
									icon={
										mode === "auto" ? (
											<ThunderboltOutlined />
										) : (
											<SafetyCertificateOutlined />
										)
									}
									onPointerDown={(event) => event.stopPropagation()}
									onClick={() => setModeMenuOpen((open) => !open)}
									style={{
										borderRadius: 0,
										background: token.colorFillQuaternary,
										border: `1px solid ${token.colorBorderSecondary}`,
										color:
											mode === "auto" ? token.colorWarning : token.colorText,
										paddingInline: 10,
									}}
								>
									{mode === "auto" ? "自动确认" : "变更前确认"}
									<DownOutlined style={{ fontSize: 10 }} />
								</Button>
								<ChatPanelMenu
									open={modeMenuOpen}
									width={250}
									items={[
										{
											key: "mode-confirm",
											label: "变更前确认",
											description: "应用变更前先询问",
											icon: <SafetyCertificateOutlined />,
											selected: mode === "confirm",
										},
										{
											key: "mode-auto",
											label: "自动确认",
											description: "直接应用变更，不再询问",
											icon: <ThunderboltOutlined />,
											selected: mode === "auto",
											warning: true,
										},
									]}
									onSelect={(key) => {
										changeMode(key === "mode-auto" ? "auto" : "confirm");
										setModeMenuOpen(false);
									}}
									onClose={() => setModeMenuOpen(false)}
								/>
							</div>
						}
						renderUserExtra={(_message, meta) => {
							const attachments = readAttachments(meta);
							if (attachments.length === 0) return null;
							return (
								<div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
									{attachments.map((attachment) => (
										<img
											key={attachment.url}
											src={attachment.url}
											alt={attachment.name ?? "图片"}
											style={{
												width: 72,
												height: 72,
												objectFit: "cover",
												border: `1px solid ${token.colorBorderSecondary}`,
											}}
										/>
									))}
								</div>
							);
						}}
						renderAssistantExtra={(message, meta) => {
							const parsed = extractDemoPatch(textOfMessage(message));
							const status = meta?.status;
							if (!parsed.ok) {
								return textOfMessage(message).trim() ? (
									<Alert
										showIcon
										type="warning"
										style={{ marginTop: 8 }}
										message={parsed.error}
									/>
								) : null;
							}
							return (
								<div style={{ marginTop: 8 }}>
									{mode === "confirm" && status !== "applied" && (
										<CandidateCard
											operations={parsed.operations}
											onApply={() =>
												applyCandidate(message.id, parsed.operations)
											}
											onDiscard={() =>
												controller.updateMessageMeta(message.id, {
													...controller.messageMeta[message.id],
													status: "discarded",
												})
											}
										/>
									)}
									{status && (
										<Tag
											color={status === "applied" ? "green" : undefined}
											style={{ marginTop: 8 }}
										>
											{status === "applied"
												? mode === "auto"
													? "已自动应用"
													: "已应用到右侧预览"
												: "已忽略本次变更"}
										</Tag>
									)}
								</div>
							);
						}}
					/>
				</div>
				<Card
					size="small"
					title="已应用变更"
					style={{
						width: 340,
						flexShrink: 0,
						height: "100%",
						overflowY: "auto",
					}}
					extra={
						<Button
							size="small"
							type="text"
							disabled={appliedEntries.length === 0}
							onClick={() => setApplied({})}
						>
							清空
						</Button>
					}
				>
					{appliedEntries.length === 0 ? (
						<Typography.Text type="secondary">
							暂无变更；对话产生的变更会出现在这里
						</Typography.Text>
					) : (
						<Space orientation="vertical" size={8} style={{ width: "100%" }}>
							{appliedEntries.map(([key, operation]) => (
								<div
									key={key}
									style={{
										border: `1px solid ${token.colorBorderSecondary}`,
										padding: 8,
									}}
								>
									<Typography.Text strong>
										{operation.label ?? key}
									</Typography.Text>
									<div style={{ marginTop: 4 }}>
										<Typography.Text type="secondary" code>
											{key}
										</Typography.Text>
									</div>
									<Typography.Paragraph
										style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}
									>
										{operation.value ?? "—"}
									</Typography.Paragraph>
								</div>
							))}
						</Space>
					)}
				</Card>
			</div>
			<input
				ref={fileInputRef}
				type="file"
				accept="image/*"
				multiple
				hidden
				onChange={handleFilePicker}
			/>
			<SelectFileModal
				open={libraryOpen}
				onCancel={() => setLibraryOpen(false)}
				multiple
				accept="image/*"
				maxCount={3}
				fetchFiles={fetchFiles}
				readUrl={readUrl}
				onSelect={(fileIds) => {
					setPendingFiles((previous) => [
						...new Set([...previous, ...fileIds]),
					]);
					setLibraryOpen(false);
				}}
			/>
		</AdminPageContent>
	);
}

/** 候选变更卡片：操作清单 + 应用/忽略 */
function CandidateCard(props: {
	operations: readonly DemoOperation[];
	onApply: () => void;
	onDiscard: () => void;
}) {
	const { token } = theme.useToken();
	return (
		<div
			style={{
				marginTop: 8,
				border: `1px solid ${token.colorBorderSecondary}`,
				background: token.colorBgContainer,
				padding: 10,
			}}
		>
			<Typography.Text strong style={{ fontSize: 12 }}>
				待应用的变更（{props.operations.length}）
			</Typography.Text>
			<ul style={{ margin: "6px 0", paddingLeft: 18, fontSize: 12 }}>
				{props.operations.map((operation) => (
					<li key={operation.key}>
						{operation.label ?? operation.key}：{operation.value ?? "—"}
					</li>
				))}
			</ul>
			<Space size={8}>
				<Button size="small" type="primary" onClick={props.onApply}>
					应用变更
				</Button>
				<Button size="small" type="text" onClick={props.onDiscard}>
					忽略
				</Button>
			</Space>
		</div>
	);
}
