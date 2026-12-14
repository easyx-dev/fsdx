/**
 * 新闻 Schema 验证测试
 */
import { describe, expect, it } from "vitest";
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

describe("newsListSchema", () => {
	it("空参数通过", () => {
		expect(newsListSchema.safeParse({}).success).toBe(true);
	});

	it("isPublished 布尔筛选通过", () => {
		expect(newsListSchema.safeParse({ isPublished: false }).success).toBe(true);
	});

	it("分页参数全链路透传通过", () => {
		const result = newsListSchema.safeParse({
			page: 2,
			pageSize: 50,
			sortField: "sortOrder",
			sortOrder: "descend",
		});
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.pageSize).toBe(50);
		}
	});
});

describe("newsSortUpdateSchema", () => {
	it("合法排序权重通过", () => {
		expect(
			newsSortUpdateSchema.safeParse({ id: "n-1", sortOrder: 10 }).success,
		).toBe(true);
	});

	it("负数排序权重失败", () => {
		expect(
			newsSortUpdateSchema.safeParse({ id: "n-1", sortOrder: -1 }).success,
		).toBe(false);
	});
});

describe("getNewsSchema", () => {
	it("有效 id 通过", () => {
		expect(getNewsSchema.safeParse({ id: "n-1" }).success).toBe(true);
	});

	it("空 id 失败", () => {
		expect(getNewsSchema.safeParse({ id: "" }).success).toBe(false);
	});
});

describe("newsPublishSchema", () => {
	it("合法发布状态变更通过", () => {
		expect(
			newsPublishSchema.safeParse({ id: "n-1", isPublished: true }).success,
		).toBe(true);
	});

	it("缺少 isPublished 失败", () => {
		expect(newsPublishSchema.safeParse({ id: "n-1" }).success).toBe(false);
	});
});

describe("newsCreateSchema", () => {
	it("仅标题创建通过，isPublished 默认为 false，isPinned 默认为 false", () => {
		const result = newsCreateSchema.safeParse({ title: "新闻标题" });
		expect(result.success).toBe(true);
		if (result.success) {
			expect(result.data.isPublished).toBe(false);
			expect(result.data.isPinned).toBe(false);
		}
	});

	it("空标题失败", () => {
		expect(newsCreateSchema.safeParse({ title: "" }).success).toBe(false);
	});

	it("isPublished 非布尔失败", () => {
		expect(
			newsCreateSchema.safeParse({ title: "x", isPublished: "published" })
				.success,
		).toBe(false);
	});

	it("可选字段 publishedAt 和 sortOrder 通过", () => {
		const result = newsCreateSchema.safeParse({
			title: "新闻标题",
			publishedAt: "2026-01-01T00:00:00.000Z",
			sortOrder: 10,
		});
		expect(result.success).toBe(true);
	});
});

describe("newsUpdateSchema", () => {
	it("合法更新通过", () => {
		expect(
			newsUpdateSchema.safeParse({
				id: "n-1",
				title: "更新标题",
				isPublished: true,
				isPinned: true,
				isRecommended: false,
			}).success,
		).toBe(true);
	});

	it("缺少必填字段失败（仅 id 不够，title 为必填）", () => {
		expect(newsUpdateSchema.safeParse({ id: "n-1" }).success).toBe(false);
	});

	it("publishedAt 为 null 通过", () => {
		expect(
			newsUpdateSchema.safeParse({
				id: "n-1",
				title: "更新标题",
				isPublished: true,
				isPinned: true,
				isRecommended: false,
				publishedAt: null,
			}).success,
		).toBe(true);
	});

	it("可选字段 publishedAt 和 sortOrder 通过", () => {
		expect(
			newsUpdateSchema.safeParse({
				id: "n-1",
				title: "更新标题",
				isPublished: true,
				isPinned: true,
				isRecommended: false,
				publishedAt: "2026-01-01T00:00:00.000Z",
				sortOrder: 10,
			}).success,
		).toBe(true);
	});
});

describe("newsImportSchema", () => {
	it("合法数组通过", () => {
		expect(
			newsImportSchema.safeParse({
				news: [{ title: "新闻1" }, { title: "新闻2" }],
			}).success,
		).toBe(true);
	});

	it("空数组通过", () => {
		expect(newsImportSchema.safeParse({ news: [] }).success).toBe(true);
	});

	it("缺少必填 title 失败", () => {
		expect(newsImportSchema.safeParse({ news: [{}] }).success).toBe(false);
	});
});

describe("newsExportSchema", () => {
	it("csv 格式通过", () => {
		expect(newsExportSchema.safeParse({ format: "csv" }).success).toBe(true);
	});

	it("json 格式通过", () => {
		expect(newsExportSchema.safeParse({ format: "json" }).success).toBe(true);
	});

	it("非法格式失败", () => {
		expect(newsExportSchema.safeParse({ format: "xml" }).success).toBe(false);
	});
});
