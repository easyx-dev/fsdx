/**
 * @fsdx/ai-chat/types —— 通用 AI 对话的纯类型层
 *
 * 零 React / 零 antd / 零环境依赖：服务端会话存取与 DB schema 可直接引用。
 * 消息附加数据统一走 `meta`，由领域自行解释（如表单补丁的处置状态、审批结果）。
 */

/** 对话消息角色 */
export type AiChatRole = "user" | "assistant";

/**
 * 可序列化的 JSON 值
 * 用于 jsonb 列与 Server Function 出参：索引签名里的 `unknown` 会被判为不可序列化，
 * 故收敛为递归 JSON 类型（与 app/src/types 的约定一致）。
 */
export type AiChatJsonValue =
	| string
	| number
	| boolean
	| null
	| AiChatJsonValue[]
	| { [key: string]: AiChatJsonValue };

/** 单条消息的领域附加元数据（如补丁处置状态），随会话持久化 */
export type AiChatMessageMeta = Record<string, AiChatJsonValue>;

/** 发送时随消息携带的图片（data URL 供模型多模态消费，url/id 用于回看） */
export interface AiChatImageInput {
	/** data URL（data:image/png;base64,...） */
	dataUrl: string;
	/** 图片 MIME（如 image/png） */
	mimeType: string;
	/** 展示地址（如 /file/r/<id>） */
	url?: string;
	/** 文件存储 id */
	id?: string;
	name?: string;
}

/** 消息附件（持久化在 meta.attachments，气泡回看用；不含 base64） */
export interface AiChatAttachment {
	id?: string;
	/** 展示地址（缺省时回落 data URL） */
	url: string;
	name?: string;
	mimeType: string;
}

/** 一条对话消息（持久化与视图共用） */
export interface AiChatMessage {
	/** 消息 id（客户端生成，随会话持久化） */
	id: string;
	role: AiChatRole;
	/** 原文：用户指令，或助手正文（可含领域产物块） */
	content: string;
	/** 领域附加元数据，服务端原样存取 */
	meta?: AiChatMessageMeta;
}

/** 最近会话快照：id + 消息 */
export interface AiChatSessionSnapshot {
	id: string;
	messages: AiChatMessage[];
}

/** 历史会话摘要（列表展示用） */
export interface AiChatSessionSummary {
	id: string;
	/** 自动生成的标题（首条用户指令截断）；空会话为 null */
	title: string | null;
	/** 最近更新时间（ISO 字符串，便于跨端传输） */
	updatedAt: string;
}

/** 宿主持久化契约：本地存储 / SFn / HTTP 均可实现 */
export interface AiChatSessionStore {
	/** 最近一次更新的会话；无会话返回 null */
	getLatestSession: () => Promise<AiChatSessionSnapshot | null>;
	/** 会话列表（按更新时间倒序，由宿主决定上限） */
	listSessions: () => Promise<AiChatSessionSummary[]>;
	/** 按 id 加载某会话消息 */
	loadSession: (sessionId: string) => Promise<AiChatMessage[]>;
	/** 整份保存；sessionId 为 null 时新建并返回新 id */
	saveSession: (
		messages: AiChatMessage[],
		sessionId: string | null,
	) => Promise<{ id: string }>;
	/** 删除某会话 */
	deleteSession: (sessionId: string) => Promise<void>;
}
