/**
 * 站内信类别共享定义：类别取值与中文标签的单一来源
 * 客户端安全，可被前端组件直接引用；取值与 `message.category` 的联合类型保持一致
 */

/** 站内信类别 */
export type MessageCategory = "system" | "notification" | "ops";

/** 全部类别（管理端筛选下拉与标签渲染共用） */
export const MESSAGE_CATEGORIES = [
	"system",
	"notification",
	"ops",
] as const satisfies readonly MessageCategory[];

/** 类别 → 中文标签 */
export const MESSAGE_CATEGORY_LABELS: Record<string, string> = {
	system: "系统",
	notification: "通知",
	ops: "运维告警",
};
