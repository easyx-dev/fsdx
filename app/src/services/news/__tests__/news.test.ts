/**
 * 新闻管理测试：CRUD + slug 生成 + 内容渲染 + 翻译
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("#/shared-services/logger", () => ({
	logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const { mockDb, mockRows } = vi.hoisted(() => {
	const rows = vi.fn().mockResolvedValue([]);
	const chain: any = {
		from: vi.fn(() => chain),
		where: vi.fn(() => chain),
		orderBy: vi.fn(() => chain),
		limit: vi.fn(() => chain),
		offset: vi.fn(() => chain),
		innerJoin: vi.fn(() => chain),
	};
	Object.defineProperty(chain, "then", {
		value: (onFulfilled: (value: unknown) => unknown) =>
			rows().then(onFulfilled),
	});
	return {
		mockRows: rows,
		mockDb: {
			select: vi.fn(() => chain),
			$count: vi.fn(),
			insert: vi.fn(() => ({ values: vi.fn(() => ({ returning: vi.fn() })) })),
			update: vi.fn(() => ({ set: vi.fn(() => ({ where: vi.fn() })) })),
			delete: vi.fn(() => ({ where: vi.fn() })),
		},
	};
});
vi.mock("#/db", () => ({ db: mockDb }));

import {
	checkRecommendedLimit,
	createNews,
	deleteNews,
	ensureUniqueSlug,
	exportAllNews,
	formatNewsExport,
	generateSlug,
	getNewsById,
	getNewsBySlug,
	getNewsList,
	importNewsItems,
	setNewsPublished,
	updateNewsRecord,
	updateNewsSortOrder,
} from "#/services/news/news.server";

const newsRecord = {
	id: "n-1",
	title: "测试新闻",
	slug: "test-news",
	isPublished: false,
	content: "{}",
	description: "",
	isPinned: false,
	isRecommended: false,
	sortOrder: 0,
	publishedAt: null,
	createdAt: new Date(),
	updatedAt: new Date(),
	deletedAt: null,
	coverImageId: null,
	externalUrl: null,
	createdById: null,
	updatedById: null,
};

describe("getNewsList", () => {
	beforeEach(() => vi.clearAllMocks());

	it("返回分页的新闻列表", async () => {
		mockRows.mockResolvedValue([newsRecord]);
		mockDb.$count.mockResolvedValue(1);

		const result = await getNewsList();
		expect(result.records).toHaveLength(1);
		expect(result.total).toBe(1);
	});
	it("支持状态筛选和分页参数", async () => {
		mockRows.mockResolvedValue([]);
		mockDb.$count.mockResolvedValue(0);
		const result = await getNewsList({
			isPublished: true,
			page: 2,
			pageSize: 10,
		});
		expect(result.total).toBe(0);
	});
	it("支持排序参数", async () => {
		mockRows.mockResolvedValue([newsRecord]);
		mockDb.$count.mockResolvedValue(1);
		const result = await getNewsList({
			sortField: "createdAt",
			sortOrder: "ascend",
		});
		expect(result.records).toHaveLength(1);
	});
});
describe("getNewsBySlug", () => {
	beforeEach(() => vi.clearAllMocks());
	it("仅返回已发布的新闻", async () => {
		mockRows.mockResolvedValue([
			{
				...newsRecord,
				isPublished: true,
				content: "<p>Hello</p>",
			},
		]);
		const result = await getNewsBySlug("test-news");
		expect(result).not.toBeNull();
		expect(result!.isPublished).toBe(true);
		expect(result!.html).toBeDefined();
	});
	it("不存在的 slug 返回 null", async () => {
		mockRows.mockResolvedValue([]);
		const result = await getNewsBySlug("不存在");
		expect(result).toBeNull();
	});
});
describe("getNewsById", () => {
	it("返回任意状态的新闻", async () => {
		mockRows.mockResolvedValue([newsRecord]);
		const result = await getNewsById("n-1");
		expect(result).not.toBeNull();
		expect(result!.id).toBe("n-1");
	});
});
describe("createNews", () => {
	it("创建新闻并返回记录", async () => {
		mockRows.mockResolvedValue([]);
		mockDb.insert.mockReturnValue({
			values: vi.fn(() => ({
				returning: vi.fn().mockResolvedValue([{ ...newsRecord, id: "new-1" }]),
			})),
		});
		const result = await createNews({ title: "新新闻", isPublished: false });
		expect(result.id).toBe("new-1");
	});
});
describe("setNewsPublished", () => {
	it("变更新闻发布状态", async () => {
		mockRows.mockResolvedValue([newsRecord]);
		const result = await setNewsPublished("n-1", true);
		expect(result.success).toBe(true);
	});
});
describe("deleteNews", () => {
	it("软删除新闻", async () => {
		mockRows.mockResolvedValue([newsRecord]);
		const result = await deleteNews("n-1");
		expect(result).toBe(true);
	});
	it("不存在的新闻返回 false", async () => {
		mockRows.mockResolvedValue([]);
		const result = await deleteNews("不存在");
		expect(result).toBe(false);
	});
});
describe("renderContent", () => {
	it("getNewsBySlug 返回 html 字段（wangEditor 直接存 HTML）", async () => {
		mockRows.mockResolvedValue([
			{
				...newsRecord,
				isPublished: true,
				content: "<p>Hello</p>",
			},
		]);
		const result = await getNewsBySlug("slug");
		expect(result!.html).toContain("<p>Hello</p>");
	});
});
describe("generateSlug", () => {
	it("中文标题使用时间戳后缀", () => {
		const slug = generateSlug("新闻标题");
		expect(slug).toMatch(/^news-\d{13}$/);
	});

	it("ASCII 标题转为 kebab-case", () => {
		expect(generateSlug("Hello World News")).toBe("hello-world-news");
	});

	it("去除非法字符并压缩连字符", () => {
		expect(generateSlug("  Foo!!  Bar??  ")).toBe("foo-bar");
	});

	it("超长标题截断到 100 字符", () => {
		const slug = generateSlug("a".repeat(150));
		expect(slug).toHaveLength(100);
	});

	it("全部为非法字符时回退为时间戳 slug", () => {
		expect(generateSlug("!!!")).toMatch(/^news-\d{13}$/);
	});
});

describe("createNews 分支", () => {
	beforeEach(() => vi.clearAllMocks());

	it("达到推荐上限时抛错", async () => {
		mockDb.$count.mockResolvedValue(5);

		await expect(
			createNews({ title: "新新闻", isRecommended: true }),
		).rejects.toThrow("最多推荐 5 条新闻");
	});

	it("slug 冲突时自动追加数字后缀", async () => {
		mockDb.$count.mockResolvedValue(0);
		mockRows
			.mockReset()
			.mockResolvedValueOnce([{ id: "n-x", slug: "test-news" }])
			.mockResolvedValueOnce([]);
		const valuesMock = vi.fn((_data: unknown) => ({
			returning: vi
				.fn()
				.mockResolvedValue([{ ...newsRecord, slug: "test-news-1" }]),
		}));
		mockDb.insert.mockReturnValue({ values: valuesMock } as any);

		await createNews({ title: "新新闻", slug: "test-news" });

		const values = valuesMock.mock.calls[0][0] as { slug: string };
		expect(values.slug).toBe("test-news-1");
	});

	it("发布状态且未传 publishedAt 时自动填充当前时间", async () => {
		mockRows.mockReset().mockResolvedValue([]);
		const valuesMock = vi.fn((_data: unknown) => ({
			returning: vi
				.fn()
				.mockResolvedValue([{ ...newsRecord, isPublished: true }]),
		}));
		mockDb.insert.mockReturnValue({ values: valuesMock } as any);
		const before = Date.now();

		await createNews({ title: "新新闻", isPublished: true });

		const values = valuesMock.mock.calls[0][0] as { publishedAt: Date | null };
		expect(values.publishedAt).toBeInstanceOf(Date);
		expect((values.publishedAt as Date).getTime()).toBeGreaterThanOrEqual(
			before - 1000,
		);
	});
});

describe("setNewsPublished 的 publishedAt 分支", () => {
	beforeEach(() => vi.clearAllMocks());

	it("首次发布时自动填充 publishedAt", async () => {
		mockRows.mockResolvedValue([{ ...newsRecord, publishedAt: null }]);
		const setMock = vi.fn((_data: unknown) => ({ where: vi.fn() }));
		mockDb.update.mockReturnValue({ set: setMock } as any);

		await setNewsPublished("n-1", true);

		const updateData = setMock.mock.calls[0][0] as { publishedAt?: Date };
		expect(updateData.publishedAt).toBeInstanceOf(Date);
	});

	it("已发布过的新闻不重复设置 publishedAt", async () => {
		mockRows.mockResolvedValue([{ ...newsRecord, publishedAt: new Date() }]);
		const setMock = vi.fn((_data: unknown) => ({ where: vi.fn() }));
		mockDb.update.mockReturnValue({ set: setMock } as any);

		await setNewsPublished("n-1", true);

		const updateData = setMock.mock.calls[0][0] as { publishedAt?: Date };
		expect(updateData.publishedAt).toBeUndefined();
	});

	it("下线时不查询现有记录", async () => {
		const setMock = vi.fn((_data: unknown) => ({ where: vi.fn() }));
		mockDb.update.mockReturnValue({ set: setMock } as any);

		await setNewsPublished("n-1", false);

		expect(mockDb.select).not.toHaveBeenCalled();
		const updateData = setMock.mock.calls[0][0] as { isPublished: boolean };
		expect(updateData.isPublished).toBe(false);
	});
});

describe("ensureUniqueSlug", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it("slug 唯一时直接返回", async () => {
		mockRows.mockResolvedValue([]);

		const result = await ensureUniqueSlug("my-slug");

		expect(result).toBe("my-slug");
	});

	it("slug 冲突时追加后缀", async () => {
		mockRows
			.mockReset()
			.mockResolvedValueOnce([{ id: "n-1" }])
			.mockResolvedValueOnce([]);

		const result = await ensureUniqueSlug("my-slug");

		expect(result).toBe("my-slug-1");
		expect(mockDb.select).toHaveBeenCalledTimes(2);
	});

	it("排除自身 id 时判断唯一", async () => {
		mockRows.mockReset().mockResolvedValue([]);

		const result = await ensureUniqueSlug("my-slug", "n-1");

		expect(result).toBe("my-slug");
	});

	it("超过 100 次冲突抛出错误", async () => {
		mockRows.mockReset().mockResolvedValue([{ id: "n-1" }]);

		await expect(ensureUniqueSlug("my-slug")).rejects.toThrow(
			'无法为 slug "my-slug" 生成唯一标识',
		);
	});
});

describe("updateNewsSortOrder", () => {
	beforeEach(() => vi.clearAllMocks());

	it("记录不存在时返回 false 且不写库", async () => {
		mockRows.mockReset().mockResolvedValue([]);

		expect(await updateNewsSortOrder("不存在", 5)).toBe(false);
		expect(mockDb.update).not.toHaveBeenCalled();
	});

	it("记录存在时写入排序权重并返回 true", async () => {
		mockRows.mockReset().mockResolvedValue([{ id: "n-1" }]);

		expect(await updateNewsSortOrder("n-1", 5)).toBe(true);
		expect(mockDb.update).toHaveBeenCalled();
	});
});

describe("checkRecommendedLimit", () => {
	beforeEach(() => vi.clearAllMocks());

	it("推荐数未达上限（5）时不抛错", async () => {
		mockDb.$count.mockResolvedValue(5);
		await expect(checkRecommendedLimit()).resolves.toBeUndefined();
	});

	it("推荐数超上限时抛错", async () => {
		mockDb.$count.mockResolvedValue(6);
		await expect(checkRecommendedLimit()).rejects.toThrow(/最多推荐/);
	});

	it("additionalCount 计入上限判断（导入场景）", async () => {
		mockDb.$count.mockResolvedValue(5);
		await expect(checkRecommendedLimit(undefined, 1)).rejects.toThrow(
			/最多推荐/,
		);
	});
});

describe("updateNewsRecord", () => {
	beforeEach(() => vi.clearAllMocks());

	it("更新成功返回新记录", async () => {
		mockDb.update.mockReturnValueOnce({
			set: () => ({
				where: () => ({ returning: () => Promise.resolve([newsRecord]) }),
			}),
		} as any);

		expect(await updateNewsRecord("n-1", { title: "新标题" })).toEqual(
			newsRecord,
		);
	});

	it("记录不存在返回 null", async () => {
		mockDb.update.mockReturnValueOnce({
			set: () => ({
				where: () => ({ returning: () => Promise.resolve([]) }),
			}),
		} as any);

		expect(await updateNewsRecord("n-x", { title: "x" })).toBeNull();
	});
});

describe("importNewsItems", () => {
	beforeEach(() => vi.clearAllMocks());

	it("已存在的标题全部跳过", async () => {
		mockRows.mockResolvedValue([{ title: "已有A" }, { title: "已有B" }]);

		const result = await importNewsItems(
			[{ title: "已有A" }, { title: "已有B" }],
			"u-1",
		);

		expect(result).toEqual({ created: 0, skipped: 2 });
		expect(mockDb.insert).not.toHaveBeenCalled();
	});

	it("新标题创建并写入", async () => {
		mockRows.mockResolvedValue([]);

		const result = await importNewsItems([{ title: "全新新闻" }], "u-1");

		expect(result).toEqual({ created: 1, skipped: 0 });
		expect(mockDb.insert).toHaveBeenCalled();
	});
});

describe("exportAllNews", () => {
	beforeEach(() => vi.clearAllMocks());

	it("返回全部未删除新闻", async () => {
		mockRows.mockResolvedValue([newsRecord]);
		expect(await exportAllNews()).toHaveLength(1);
	});
});

describe("formatNewsExport", () => {
	it("csv 输出含数据行", () => {
		const result = formatNewsExport([newsRecord as any], "csv");
		expect(result.format).toBe("csv");
		expect(result.content).toContain("测试新闻");
	});

	it("json 输出可解析", () => {
		const result = formatNewsExport([newsRecord as any], "json");
		expect(result.format).toBe("json");
		expect(() => JSON.parse(result.content)).not.toThrow();
	});
});
