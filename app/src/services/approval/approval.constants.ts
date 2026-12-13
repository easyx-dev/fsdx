/**
 * 审批模块的宿主侧常量
 *
 * 主体类型、链接与通知场景在此集中，供服务层、SFn 与 AI 端点共用。
 */

/** 内置主体类型 */
export const APPROVAL_SUBJECT_TYPES = {
	FORM_INSTANCE: "form_instance",
	NEWS: "news",
	EXTERNAL: "external",
} as const;

/** 通配主体类型：不限制绑定到哪一种业务 */
export const APPROVAL_SUBJECT_ANY = "*";

// 路径常量是客户端与服务端共用的（客户端层不允许引用 #/services/**），故定义在 constants
export {
	APPROVAL_PAGE_PATH,
	APPROVAL_TODO_PATH,
	approvalAttachmentLink,
	approvalInstanceLink,
	approvalTaskLink,
} from "#/constants/approval";

/** 推送/通知场景：审批相关统一前缀，便于渠道策略按场景配置 */
export const APPROVAL_SCENES = {
	TASK_ASSIGNED: "approval-task",
	INSTANCE_RESULT: "approval-result",
	CC: "approval-cc",
	NUDGE: "approval-nudge",
} as const;

/** 审批流程设计场景：AI 会话落 ai_conversation 时按此场景隔离 */
export const APPROVAL_DESIGN_SCENE = "approval.design";

/** 审批流程模板主体类型：会话归属对象是审批流程 id */
export const APPROVAL_FLOW_SUBJECT = "approval-flow";
