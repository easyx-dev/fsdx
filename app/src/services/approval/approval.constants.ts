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

/** 审批处理页路径 */
export const APPROVAL_PAGE_PATH = "/portal/approvals";

/** 审批任务链接：带 taskId，避免同一实例多节点同人时定位不到任务 */
export function approvalTaskLink(instanceId: string, taskId: string): string {
	return `${APPROVAL_PAGE_PATH}/${instanceId}?task=${taskId}`;
}

/** 审批实例详情路径（只读） */
export function approvalInstanceLink(instanceId: string): string {
	return `${APPROVAL_PAGE_PATH}/${instanceId}`;
}

/** 门户待办中心路径（催办通知指向这里） */
export const APPROVAL_TODO_PATH = "/portal/todos";

/** 附件读取地址：审批包只存文件 id，读取链接由宿主注入 */
export function approvalAttachmentLink(fileId: string): string {
	return `/file/r/${fileId}`;
}

/** 推送/通知场景：审批相关统一前缀，便于渠道策略按场景配置 */
export const APPROVAL_SCENES = {
	TASK_ASSIGNED: "approval-task",
	INSTANCE_RESULT: "approval-result",
	CC: "approval-cc",
	NUDGE: "approval-nudge",
} as const;
