/**
 * 右栏 AI 面板：对话 + 补丁候选卡片（应用 / 忽略）
 *
 * 应用动作交给宿主（校验后写入画布），面板只负责呈现与状态标记。
 */

import type { AiChatMessageMeta } from "@fsdx/ai-chat/react";
import { ChatPanel } from "@fsdx/ai-chat/react";
import type { UIMessage } from "@tanstack/ai-react";
import { Alert, Button, Card, Space, Tag, Typography } from "antd";
import { useState } from "react";
import { extractFlowPatch, type FlowOperation, stripFlowPatch } from "../ai";
import type { FlowIssue } from "../schema";
import type { ApprovalAiChatController } from "./chat/use-approval-ai-chat";
import type { ApprovalPatchStatus } from "./types";

export interface DesignerAiPanelProps {
	controller: ApprovalAiChatController;
	/** 应用补丁：宿主做结构校验并写入画布，返回阻断问题 */
	onApply: (
		operations: FlowOperation[],
		instruction: string,
	) => { issues: readonly FlowIssue[] };
	selectedNodeId?: string | null;
	readOnly?: boolean;
}

const SUGGESTIONS = [
	"帮我生成一个三级审批流程：直属上级 → 部门负责人 → 财务，金额大于 1 万才需要财务",
	"把第二个节点改成会签，角色内所有人通过才继续",
	"在最后一个节点前加一个抄送节点，抄送给发起人部门负责人",
];

function PatchCard({
	message,
	meta,
	status,
	onApply,
	onDiscard,
}: {
	message: UIMessage;
	meta: AiChatMessageMeta | undefined;
	status: ApprovalPatchStatus | undefined;
	onApply: () => readonly FlowIssue[];
	onDiscard: () => void;
}) {
	const [issues, setIssues] = useState<readonly FlowIssue[]>([]);
	const text = message.parts
		.map((part) => (part.type === "text" ? part.content : ""))
		.join("");
	const patch = extractFlowPatch(text);
	if (patch.operations.length === 0) return null;

	const blocked = issues.filter((item) => item.severity === "error");

	return (
		<Card size="small" className="!mt-2">
			<Space direction="vertical" size={6} className="w-full">
				<Space size={6} wrap>
					<Tag color="purple">流程补丁</Tag>
					<Typography.Text type="secondary" className="text-[12px]">
						{patch.operations.length} 个操作
					</Typography.Text>
					{status === "applied" ? <Tag color="green">已应用</Tag> : null}
					{status === "discarded" ? <Tag>已忽略</Tag> : null}
					{meta?.thinking ? <Tag>含思考</Tag> : null}
				</Space>
				{patch.errors.length > 0 ? (
					<Alert type="warning" showIcon message={patch.errors.join("；")} />
				) : null}
				{status === undefined ? (
					<Space>
						<Button
							type="primary"
							size="small"
							onClick={() => {
								const result = onApply();
								setIssues(result);
							}}
						>
							应用到画布
						</Button>
						<Button size="small" onClick={onDiscard}>
							忽略
						</Button>
					</Space>
				) : null}
				{blocked.length > 0 ? (
					<Alert
						type="error"
						showIcon
						message="补丁未通过校验"
						description={
							<ul className="m-0 pl-4">
								{blocked.map((item) => (
									<li key={`${item.code}-${item.path ?? ""}`}>
										{item.message}
									</li>
								))}
							</ul>
						}
					/>
				) : null}
			</Space>
		</Card>
	);
}

export function DesignerAiPanel({
	controller,
	onApply,
	selectedNodeId,
	readOnly,
}: DesignerAiPanelProps) {
	if (!controller.canUse || readOnly) {
		return (
			<div className="p-4">
				<Alert
					type="info"
					showIcon
					message="AI 生成不可用"
					description="需要「AI 生成审批流程」权限，且流程未处于只读状态。"
				/>
			</div>
		);
	}

	const apply = (
		message: UIMessage,
		instruction: string,
	): readonly FlowIssue[] => {
		const text = message.parts
			.map((part) => (part.type === "text" ? part.content : ""))
			.join("");
		const patch = extractFlowPatch(text);
		const result = onApply(patch.operations, instruction);
		const hasError = result.issues.some((item) => item.severity === "error");
		if (!hasError) controller.markStatus(message.id, "applied");
		return result.issues;
	};

	return (
		<ChatPanel
			controller={controller}
			title="AI 画流程"
			emptyTitle="描述一段审批流程"
			emptyHint="AI 会给出节点与连线补丁，确认后写入画布。"
			placeholder="例如：创建部门负责人审批，金额大于 1 万再加财务会签"
			suggestions={SUGGESTIONS}
			composerExtra={
				selectedNodeId ? (
					<Typography.Text type="secondary" className="text-[12px]">
						当前选中节点：{selectedNodeId}
					</Typography.Text>
				) : null
			}
			transformAssistantText={stripFlowPatch}
			renderAssistantExtra={(message, meta) => {
				const instruction = controller.instructionOf(message.id) ?? "";
				return (
					<PatchCard
						message={message}
						meta={meta}
						status={controller.statuses[message.id]}
						onApply={() => apply(message, instruction)}
						onDiscard={() => controller.markStatus(message.id, "discarded")}
					/>
				);
			}}
		/>
	);
}
