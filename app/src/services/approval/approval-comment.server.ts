/**
 * 审批意见模板：读取「审批意见模板」字典，按处理动作过滤
 *
 * 用字典承载而不是独立建表：意见模板本质是「可配置文本选项 + 排序 + 启停」，
 * 字典管理已经具备增删改、排序、缓存与导入导出，无需再造一套。
 * 条目约定：`label` 是意见正文，`extra`（JSON）声明适用动作。
 */

import {
	createDictItemData,
	deleteDictItemRecord,
	getDictItems,
	setDictItemStatus,
	updateDictItemRecord,
} from "#/shared-services/dict/dict.server";

/** 意见模板字典的 slug */
export const APPROVAL_COMMENT_DICT_SLUG = "approval_comment";

/** 意见适用的处理动作 */
export type ApprovalCommentAction = "approve" | "reject" | "return";

/** 一条意见模板 */
export interface ApprovalCommentTemplate {
	id: string;
	text: string;
	/** 适用动作；为空表示全部动作可用 */
	actions: readonly ApprovalCommentAction[];
}

/** 解析 extra 里的适用动作，格式不合法视为全部适用 */
function parseActions(extra: string | null): ApprovalCommentAction[] {
	if (!extra) return [];
	try {
		const parsed = JSON.parse(extra) as { actions?: unknown };
		if (!Array.isArray(parsed.actions)) return [];
		return parsed.actions.filter(
			(item): item is ApprovalCommentAction =>
				item === "approve" || item === "reject" || item === "return",
		);
	} catch {
		return [];
	}
}

/** 单页读取上限：字典侧 pageSize 有上限，超过时循环取全量 */
const COMMENT_PAGE_SIZE = 100;

/** 取全部意见模板条目（跨页拉全，避免静默截断） */
async function loadAllCommentRows() {
	const rows = [];
	let page = 1;
	while (true) {
		const result = await getDictItems({
			dictSlug: APPROVAL_COMMENT_DICT_SLUG,
			page,
			pageSize: COMMENT_PAGE_SIZE,
		});
		rows.push(...result.records);
		if (result.records.length < COMMENT_PAGE_SIZE) break;
		page += 1;
	}
	return rows;
}

/** 列出意见模板；传 action 时只返回适用于该动作的条目 */
export async function listApprovalCommentTemplates(
	action?: ApprovalCommentAction,
): Promise<ApprovalCommentTemplate[]> {
	return (await loadAllCommentRows())
		.filter((item) => item.status === "active")
		.map((item) => ({
			id: item.id,
			text: item.label,
			actions: parseActions(item.extra),
		}))
		.filter(
			(template) =>
				!action ||
				template.actions.length === 0 ||
				template.actions.includes(action),
		);
}

/** 管理端视图：包含停用条目与排序，供意见模板维护页使用 */
export async function listApprovalCommentTemplatesForAdmin(): Promise<
	Array<ApprovalCommentTemplate & { status: string; sortOrder: number }>
> {
	const result = await getDictItems({
		dictSlug: APPROVAL_COMMENT_DICT_SLUG,
		page: 1,
		pageSize: 200,
		sortField: "sortOrder",
		sortOrder: "ascend",
	});
	return result.records.map((item) => ({
		id: item.id,
		text: item.label,
		actions: parseActions(item.extra),
		status: item.status,
		sortOrder: item.sortOrder,
	}));
}

/** 新建一条意见模板 */
export async function createApprovalCommentTemplate(input: {
	text: string;
	actions: readonly ApprovalCommentAction[];
}): Promise<void> {
	await createDictItemData({
		dictSlug: APPROVAL_COMMENT_DICT_SLUG,
		label: input.text,
		// value 只作唯一键，用随机值避免同毫秒并发创建撞唯一约束
		value: `comment_${crypto.randomUUID()}`,
		extraType: "json",
		extra: JSON.stringify({ actions: input.actions }),
	});
}

/** 修改意见模板正文与适用动作 */
export async function updateApprovalCommentTemplate(input: {
	id: string;
	text: string;
	actions: readonly ApprovalCommentAction[];
}): Promise<boolean> {
	return updateDictItemRecord(input.id, {
		label: input.text,
		extra: JSON.stringify({ actions: input.actions }),
	});
}

/** 启停意见模板 */
export async function setApprovalCommentTemplateStatus(
	id: string,
	enabled: boolean,
): Promise<boolean> {
	return setDictItemStatus(id, enabled ? "active" : "disabled");
}

/** 删除意见模板 */
export async function deleteApprovalCommentTemplate(
	id: string,
): Promise<boolean> {
	return deleteDictItemRecord(id);
}
