/**
 * 编排器对外契约：宿主注入的目录检索、AI 会话与设计器回调
 *
 * 包内不调任何宿主 SFn：用户/角色/部门检索与 AI 会话存取都由宿主实现后注入，
 * 这样门户、管理端或独立部署都能复用同一套编排器。
 */

import type { AiChatMessage, AiChatSessionSummary } from "@fsdx/ai-chat/types";
import type { UIMessage } from "@tanstack/ai-react";
import type {
	ApprovalFlowConfig,
	FlowFieldDescriptor,
	FlowIssue,
	FlowProgress,
} from "../schema";

/** 用户选项 */
export interface ApprovalUserOption {
	id: string;
	username: string;
	deptNames?: readonly string[];
}

/** 角色选项 */
export interface ApprovalRoleOption {
	id: string;
	name: string;
}

/** 部门树节点（含负责人） */
export interface ApprovalDeptNode {
	id: string;
	name: string;
	leaderUserId: string | null;
	leaderName: string | null;
	children: ApprovalDeptNode[];
}

/** 目录检索能力 */
export interface ApprovalDirectory {
	searchUsers: (keyword?: string) => Promise<ApprovalUserOption[]>;
	listRoles: () => Promise<ApprovalRoleOption[]>;
	getDeptTree: () => Promise<ApprovalDeptNode[]>;
}

/** AI 对话配置（与表单设计器同构） */
export interface ApprovalAiChatConfig {
	canUse: boolean;
	endpoint: string;
	/** 流程模板 id：切换时重载会话 */
	flowId: string;
	getLatestSession: () => Promise<{
		id: string;
		messages: AiChatMessage[];
	} | null>;
	listSessions: () => Promise<AiChatSessionSummary[]>;
	loadSession: (sessionId: string) => Promise<AiChatMessage[]>;
	saveSession: (
		messages: AiChatMessage[],
		sessionId: string | null,
	) => Promise<{ id: string }>;
	deleteSession: (sessionId: string) => Promise<void>;
	/** 补丁应用后通知宿主（用于记录 aiPrompt） */
	onApplied?: (instruction: string) => void;
	/** 一轮回复完成（供自动应用模式） */
	onAssistantFinished?: (message: UIMessage) => void;
}

/** 补丁处置状态 */
export type ApprovalPatchStatus = "pending" | "applied" | "discarded";

/** 编排器 props */
export interface ApprovalDesignerProps {
	config: ApprovalFlowConfig;
	/** 主体字段契约：条件与可写字段候选 */
	subjectFields: readonly FlowFieldDescriptor[];
	directory: ApprovalDirectory;
	/** 草稿保存 */
	onSave: (config: ApprovalFlowConfig) => Promise<void> | void;
	/** 画布内容变化（宿主用于自动保存草稿） */
	onChange?: (config: ApprovalFlowConfig) => void;
	onPublish?: (config: ApprovalFlowConfig) => Promise<void> | void;
	readOnly?: boolean;
	saving?: boolean;
	publishing?: boolean;
	/** 顶部标题与重命名 */
	title?: string;
	onRename?: (name: string) => Promise<void> | void;
	/** 解析预览：返回该节点在当前用户名下的审批人 */
	onPreviewApprovers?: (
		nodeId: string,
	) => Promise<{ userIds: string[]; names: string[]; externalIds: string[] }>;
	ai?: ApprovalAiChatConfig;
	/** 顶部插槽 */
	headerLeading?: React.ReactNode;
	headerSecondary?: React.ReactNode;
	/** 顶栏右侧 JSON 左侧的状态位（如自动保存状态） */
	headerStatus?: React.ReactNode;
	/** 顶栏 JSON 右侧、保存草稿前的宿主操作（如配置菜单） */
	headerAfterJsonActions?: React.ReactNode;
	/** 校验问题变化回调（宿主可在 header 展示） */
	onIssuesChange?: (issues: readonly FlowIssue[]) => void;
}

/** 只读流程图 props */
export interface ApprovalFlowGraphProps {
	config: ApprovalFlowConfig;
	/** 进度着色（详情页传入实例进度） */
	progress?: FlowProgress;
	/** 画布高度（默认 320） */
	height?: number;
	/** 是否显示控制条 */
	controls?: boolean;
}
