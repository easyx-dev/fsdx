/**
 * 新闻路由共享 Server Function
 */
import { createServerFn } from "@tanstack/react-start";
import { adminPermGuard } from "#/middleware/admin-auth";
import { ADMIN_PERMISSIONS } from "#/permissions/admin-permissions";
import {
	getNewsSchema,
	newsCreateSchema,
	newsExportSchema,
	newsImportSchema,
	newsListSchema,
	newsPublishSchema,
	newsSortUpdateSchema,
	newsUpdateSchema,
} from "#/services/news/news.schemas";
import {
	checkRecommendedLimit,
	createNews,
	deleteNews,
	ensureUniqueSlug,
	exportAllNews,
	formatNewsExport,
	getNewsById,
	getNewsList,
	importNewsItems,
	type NewsUpdateData,
	setNewsPublished,
	updateNewsRecord,
	updateNewsSortOrder,
} from "#/services/news/news.server";
import { logCrud } from "#/shared-services/operation-log/operation-log.server";

/** 获取新闻列表（分页、筛选、排序） */
export const getNewsListSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_VIEW)])
	.validator(newsListSchema)
	.handler(
		async ({
			data: { isPublished, page = 1, pageSize = 20, sortField, sortOrder },
		}) => {
			return getNewsList({
				isPublished,
				page,
				pageSize,
				sortField,
				sortOrder,
			});
		},
	);

/** 根据 id 获取单条新闻 */
export const getNewsByIdSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_VIEW)])
	.validator(getNewsSchema)
	.handler(async ({ data: { id } }) => {
		return getNewsById(id);
	});

/** 新建新闻 */
export const createNewsSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_CREATE)])
	.validator(newsCreateSchema)
	.handler(async ({ data, context }) => {
		const record = await createNews({
			...data,
			externalUrl: data.externalUrl || undefined,
			publishedAt: data.publishedAt || undefined,
			sortOrder: data.sortOrder,
			createdById: context.user.id,
		});
		logCrud(context.user, "news", "create", {
			id: record.id,
			name: record.title,
		});
		return record;
	});

/** 更新新闻 */
export const updateNewsSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_EDIT)])
	.validator(newsUpdateSchema)
	.handler(async ({ data, context }) => {
		const existing = await getNewsById(data.id);
		if (!existing) throw new Error("新闻不存在或已被删除");

		if (data.isRecommended && !existing.isRecommended) {
			await checkRecommendedLimit(data.id);
		}

		let slug = existing.slug;
		if (data.slug && data.slug !== existing.slug) {
			slug = await ensureUniqueSlug(data.slug, data.id);
		}

		const publishedAtValue =
			data.publishedAt !== undefined
				? data.publishedAt
					? new Date(data.publishedAt)
					: null
				: undefined;

		const updateData: NewsUpdateData = {
			title: data.title,
			description: data.description,
			content: data.content,
			coverImageId: data.coverImageId,
			externalUrl: data.externalUrl,
			isPublished: data.isPublished,
			isPinned: data.isPinned,
			isRecommended: data.isRecommended,
			sortOrder: data.sortOrder,
			slug,
		};

		for (const key of Object.keys(updateData)) {
			if (updateData[key as keyof NewsUpdateData] === undefined)
				delete updateData[key as keyof NewsUpdateData];
		}

		if (publishedAtValue !== undefined) {
			updateData.publishedAt = publishedAtValue;
		} else if (data.isPublished && !existing.publishedAt) {
			updateData.publishedAt = new Date();
		}

		const record = await updateNewsRecord(data.id, updateData);

		logCrud(context.user, "news", "update", { id: data.id, name: data.title });
		return record ?? null;
	});

/** 删除新闻（软删除） */
export const deleteNewsSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_DELETE)])
	.validator(getNewsSchema)
	.handler(async ({ data: { id }, context }) => {
		const newsRecord = await getNewsById(id);
		await deleteNews(id);
		logCrud(context.user, "news", "delete", {
			id: id,
			name: newsRecord?.title ?? id,
		});
		return { success: true };
	});

/** 变更新闻发布状态（上架 / 下架） */
export const setNewsPublishedSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_PUBLISH)])
	.validator(newsPublishSchema)
	.handler(async ({ data: { id, isPublished }, context }) => {
		const newsRecord = await getNewsById(id);
		const result = await setNewsPublished(id, isPublished);
		logCrud(context.user, "news", "set_published", {
			id: id,
			name: newsRecord?.title || id,
		});
		return result;
	});

/** 列表内联修改排序权重（仅更新一个字段，避免复用整表更新回写其它字段） */
export const updateNewsSortSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_EDIT)])
	.validator(newsSortUpdateSchema)
	.handler(async ({ data: { id, sortOrder }, context }) => {
		const updated = await updateNewsSortOrder(id, sortOrder);
		if (!updated) throw new Error("新闻不存在或已被删除");
		logCrud(
			context.user,
			"news",
			"update",
			{ id },
			{ detail: { field: "sortOrder", to: sortOrder } },
		);
		return { success: true };
	});

/** 批量导入新闻（按标题去重） */
export const importNewsSFn = createServerFn({ method: "POST" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_IMPORT)])
	.validator(newsImportSchema)
	.handler(async ({ data, context }) => {
		const newRecommendedCount = data.news.filter((r) => r.isRecommended).length;
		if (newRecommendedCount > 0) {
			await checkRecommendedLimit(undefined, newRecommendedCount);
		}

		const { created, skipped } = await importNewsItems(
			data.news,
			context.user.id,
		);

		logCrud(context.user, "news", "import", undefined, { detail: { created } });
		return { created, skipped };
	});

/** 导出新闻数据（CSV 或 JSON） */
export const exportNewsSFn = createServerFn({ method: "GET" })
	.middleware([adminPermGuard(ADMIN_PERMISSIONS.NEWS_EXPORT)])
	.validator(newsExportSchema)
	.handler(async ({ data: { format } }) => {
		const records = await exportAllNews();
		return formatNewsExport(records, format);
	});
