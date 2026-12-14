/**
 * 新闻模块 Zod Schema：管理端 + 前台共用，单一来源
 */

import { z } from "zod";
import {
	listSchema,
	sortOrderUpdateSchema,
	togglePublishedSchema,
} from "#/validators/common.schemas";

/** 通过 id 获取/删除单条新闻 */
export const getNewsSchema = z.object({ id: z.string().min(1) });

/** 新闻列表查询（管理端）：通用分页 / 排序参数 + 业务筛选 */
export const newsListSchema = listSchema.extend({
	isPublished: z.boolean().optional(),
});

/** 变更新闻发布状态（上架 / 下架）：与列表内联开关共用通用 schema，避免同形定义两处维护 */
export const newsPublishSchema = togglePublishedSchema;

/** 列表内联修改排序权重 */
export const newsSortUpdateSchema = sortOrderUpdateSchema;

/** 新闻导入 */
export const newsImportSchema = z.object({
	news: z.array(
		z.object({
			title: z.string().min(1),
			description: z.string().optional(),
			content: z.string().optional(),
			externalUrl: z.string().optional(),
			coverImageId: z.string().optional(),
			isPublished: z.boolean().default(false),
			isPinned: z.boolean().default(false),
			isRecommended: z.boolean().default(false),
			sortOrder: z.number().int().default(0),
		}),
	),
});

/** 新闻导出 */
export const newsExportSchema = z.object({
	format: z.enum(["csv", "json"]),
});

/** 新建新闻 */
export const newsCreateSchema = z.object({
	title: z.string().min(1).max(500),
	slug: z.string().max(500).optional(),
	description: z.string().optional(),
	content: z.string().optional(),
	externalUrl: z.string().url("请输入合法的 URL").optional().or(z.literal("")),
	coverImageId: z.string().optional(),
	isPublished: z.boolean().default(false),
	isPinned: z.boolean().default(false),
	isRecommended: z.boolean().default(false),
	publishedAt: z.string().optional(),
	sortOrder: z.number().int().optional(),
});

/** 更新新闻 */
export const newsUpdateSchema = z.object({
	id: z.string().min(1),
	title: z.string().min(1).max(500),
	slug: z.string().max(500).optional(),
	description: z.string().optional(),
	content: z.string().optional(),
	externalUrl: z.string().url("请输入合法的 URL").optional().or(z.literal("")),
	coverImageId: z.string().optional().nullable(),
	isPublished: z.boolean(),
	isPinned: z.boolean(),
	isRecommended: z.boolean(),
	publishedAt: z.string().optional().nullable(),
	sortOrder: z.number().int().optional(),
});
