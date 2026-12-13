/**
 * 设计器 AI 面板：通用对话工作台 + 表单产物插槽
 *
 * 通用部分（历史/新会话/气泡/输入）来自 `@fsdx/ai-chat/react`（逻辑 + antd 视图同包内聚）；
 * 这里注入表单语义：快捷指令、确认方式切换、重试分段展示、补丁候选卡片与处置状态。
 */

import {
	BulbOutlined,
	DownOutlined,
	FormOutlined,
	SafetyCertificateOutlined,
	SwapOutlined,
	ThunderboltOutlined,
} from "@ant-design/icons";
import {
	ChatPanel,
	type ChatPanelCommand,
	ChatPanelMenu,
	textOfMessage,
} from "@fsdx/ai-chat/react";
import { Alert, Button, Space, Tag, Typography, theme } from "antd";
import { useMemo, useState } from "react";
import {
	type AuthoringSelection,
	extractFormPatch,
	type FormOperation,
	stripFormPatch,
	summarizeFormOperations,
} from "../ai";
import type { FormSchema } from "../schema/form.types";
import type {
	FormAiApplyMode,
	FormAiChatController,
} from "./chat/use-form-ai-chat";

/** 空态推荐指令（直接发送） */
const PRESET_PROMPTS = [
	"帮我创建一个差旅报销表单（含明细与合计）",
	"把选中的字段移到明细里，并调整显示顺序",
	"给金额字段加上必填校验",
];

/** 快捷指令：短标题 + 完整提示词（点击填入输入框，可编辑后发送） */
const PRESET_COMMANDS: ChatPanelCommand[] = [
	{
		key: "preset-travel",
		label: "差旅报销表单",
		prompt: "帮我创建一个差旅报销表单（含明细与合计）",
		icon: <FormOutlined />,
	},
	{
		key: "preset-detail",
		label: "移到明细并排序",
		prompt: "把选中的字段移到明细里，并调整显示顺序",
		icon: <SwapOutlined />,
	},
	{
		key: "preset-required",
		label: "金额必填校验",
		prompt: "给金额字段加上必填校验",
		icon: <SafetyCertificateOutlined />,
	},
];

export interface DesignerAiPanelProps {
	controller: FormAiChatController;
	/** 画布当前 schema（补丁摘要展示用） */
	schema: FormSchema;
	/** 已加入对话的选中字段 */
	selection: readonly AuthoringSelection[];
	/** 外部自定义快捷指令（提示词）；缺省用内置三条 */
	prompts?: readonly string[];
	/** 补丁应用确认方式（受控） */
	applyMode: FormAiApplyMode;
	onApplyModeChange: (mode: FormAiApplyMode) => void;
	onRemoveSelection: (path: string) => void;
	/** 发送前清空已选上下文 */
	onSend: (instruction: string) => void;
	onApply: (messageId: string, operations: FormOperation[]) => void;
	onDiscard: (messageId: string) => void;
}

export function DesignerAiPanel(props: DesignerAiPanelProps) {
	const { token } = theme.useToken();
	const [modeMenuOpen, setModeMenuOpen] = useState(false);
	const prompts = props.prompts ?? PRESET_PROMPTS;

	const commands = useMemo<ChatPanelCommand[]>(() => {
		if (props.prompts) {
			return props.prompts.map((prompt, index) => ({
				key: `custom-${index}`,
				label: prompt.length > 12 ? `${prompt.slice(0, 12)}…` : prompt,
				prompt,
				icon: <BulbOutlined />,
			}));
		}
		return PRESET_COMMANDS;
	}, [props.prompts]);

	return (
		<ChatPanel
			controller={props.controller}
			title="AI 助手"
			suggestions={prompts}
			commands={commands}
			emptyTitle="AI 表单助手"
			emptyHint="用对话创建表单、增删字段、调整类型与布局；改动会先生成候选补丁。"
			placeholder="描述要创建或调整的表单，例如：帮我创建一个采购申请表单"
			onSend={props.onSend}
			transformAssistantText={stripFormPatch}
			composerExtra={
				props.selection.length > 0 && (
					<Space size={4} wrap>
						{props.selection.map((field) => (
							<Tag
								key={field.path}
								closable
								onClose={() => props.onRemoveSelection(field.path)}
								style={{ marginInlineEnd: 0, fontSize: 11 }}
							>
								{field.label}
							</Tag>
						))}
					</Space>
				)
			}
			composerActions={
				<div style={{ position: "relative" }}>
					<Button
						size="small"
						type="text"
						data-testid="ai-chat-mode-toggle"
						onPointerDown={(event) => event.stopPropagation()}
						onClick={() => setModeMenuOpen((open) => !open)}
						style={{
							paddingInline: 6,
							color:
								props.applyMode === "auto"
									? token.colorWarning
									: token.colorText,
						}}
					>
						{props.applyMode === "auto" ? "自动确认" : "变更前确认"}
						<DownOutlined style={{ fontSize: 10 }} />
					</Button>
					<ChatPanelMenu
						open={modeMenuOpen}
						width={250}
						align="left"
						items={[
							{
								key: "mode-confirm",
								label: "变更前确认",
								description: "应用变更前先询问",
								icon: <SafetyCertificateOutlined />,
								selected: props.applyMode === "confirm",
							},
							{
								key: "mode-auto",
								label: "自动确认",
								description: "直接应用变更，不再询问",
								icon: <ThunderboltOutlined />,
								selected: props.applyMode === "auto",
								warning: true,
							},
						]}
						onSelect={(key) => {
							props.onApplyModeChange(key === "mode-auto" ? "auto" : "confirm");
							setModeMenuOpen(false);
						}}
						onClose={() => setModeMenuOpen(false)}
					/>
				</div>
			}
			renderAssistantExtra={(message, meta) => {
				const raw = textOfMessage(message);
				const parsed = extractFormPatch(raw);
				const patch = parsed.ok ? parsed.operations : [];
				const status = meta?.status;
				return (
					<>
						{!parsed.ok && (
							<Alert
								showIcon
								type="warning"
								style={{ marginTop: 8 }}
								message={parsed.error}
							/>
						)}
						{patch.length > 0 && status !== "applied" && (
							<PatchCard
								schema={props.schema}
								operations={patch}
								onApply={() => props.onApply(message.id, patch)}
								onDiscard={() => props.onDiscard(message.id)}
							/>
						)}
						{status && (
							<Tag
								color={status === "applied" ? "green" : undefined}
								style={{ marginTop: 8 }}
							>
								{status === "applied"
									? props.applyMode === "auto"
										? "已自动应用"
										: "已应用到画布"
									: "已忽略本次改动"}
							</Tag>
						)}
					</>
				);
			}}
		/>
	);
}

/** 补丁候选卡片：改动清单 + 应用/忽略 */
function PatchCard(props: {
	schema: FormSchema;
	operations: readonly FormOperation[];
	onApply: () => void;
	onDiscard: () => void;
}) {
	const { token } = theme.useToken();
	const summary = useMemo(
		() => summarizeFormOperations(props.schema, props.operations),
		[props.schema, props.operations],
	);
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
				待应用的改动（{summary.length}）
			</Typography.Text>
			<ul style={{ margin: "6px 0", paddingLeft: 18, fontSize: 12 }}>
				{summary.map((item, index) => (
					<li key={index}>{item}</li>
				))}
			</ul>
			<Space size={8}>
				<Button size="small" type="primary" onClick={props.onApply}>
					应用改动
				</Button>
				<Button size="small" type="text" onClick={props.onDiscard}>
					忽略
				</Button>
			</Space>
		</div>
	);
}
