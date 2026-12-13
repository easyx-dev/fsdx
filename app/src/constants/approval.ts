/**
 * 审批的路径常量（同构）
 *
 * 通知链接、附件入口与门户页面共用同一份路径定义：服务端据此生成站内信链接、
 * 客户端据此渲染入口，两侧各写一份会静默漂移。放在 `constants/` 是因为客户端层
 * 不允许引用 `#/services/**`（构建期 import-protection 会拒绝）。
 */

/** 门户审批页路径 */
export const APPROVAL_PAGE_PATH = "/portal/approvals";

/** 门户待办中心路径（催办通知指向这里） */
export const APPROVAL_TODO_PATH = "/portal/todos";

/** 审批任务链接：带 taskId，避免同一实例多节点同人时定位不到任务 */
export function approvalTaskLink(instanceId: string, taskId: string): string {
	return `${APPROVAL_PAGE_PATH}/${instanceId}?task=${taskId}`;
}

/** 审批实例详情路径（只读） */
export function approvalInstanceLink(instanceId: string): string {
	return `${APPROVAL_PAGE_PATH}/${instanceId}`;
}

/** 附件读取地址：审批包只存文件 id，读取链接由宿主注入 */
export function approvalAttachmentLink(fileId: string): string {
	return `/file/r/${fileId}`;
}
