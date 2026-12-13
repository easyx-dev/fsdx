/**
 * 审批意见模板：字典读取、按动作过滤与管理入口的委托参数
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
	mockGetDictItems,
	mockCreateItem,
	mockUpdateItem,
	mockSetStatus,
	mockDeleteItem,
} = vi.hoisted(() => ({
	mockGetDictItems: vi.fn(),
	mockCreateItem: vi.fn(),
	mockUpdateItem: vi.fn(),
	mockSetStatus: vi.fn(),
	mockDeleteItem: vi.fn(),
}));

vi.mock("#/shared-services/dict/dict.server", () => ({
	getDictItems: mockGetDictItems,
	createDictItemData: mockCreateItem,
	updateDictItemRecord: mockUpdateItem,
	setDictItemStatus: mockSetStatus,
	deleteDictItemRecord: mockDeleteItem,
}));

const {
	APPROVAL_COMMENT_DICT_SLUG,
	listApprovalCommentTemplates,
	listApprovalCommentTemplatesForAdmin,
	createApprovalCommentTemplate,
	updateApprovalCommentTemplate,
	setApprovalCommentTemplateStatus,
	deleteApprovalCommentTemplate,
} = await import("../approval-comment.server");

const row = (
	id: string,
	label: string,
	extra: string | null,
	status = "active",
	sortOrder = 0,
) => ({ id, label, extra, status, sortOrder });

describe("approval-comment", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe("listApprovalCommentTemplates", () => {
		it("只返回启用条目，并解析适用动作", async () => {
			mockGetDictItems.mockResolvedValue({
				records: [
					row("1", "同意", JSON.stringify({ actions: ["approve"] })),
					row("2", "停用条目", null, "disabled"),
				],
			});
			const templates = await listApprovalCommentTemplates();
			expect(templates).toEqual([
				{ id: "1", text: "同意", actions: ["approve"] },
			]);
			expect(mockGetDictItems).toHaveBeenCalledWith({
				dictSlug: APPROVAL_COMMENT_DICT_SLUG,
				page: 1,
				pageSize: 100,
			});
		});

		it("按动作过滤：未声明动作的条目对任何动作都可用", async () => {
			mockGetDictItems.mockResolvedValue({
				records: [
					row("1", "通用", null),
					row("2", "仅驳回", JSON.stringify({ actions: ["reject"] })),
				],
			});
			const forApprove = await listApprovalCommentTemplates("approve");
			expect(forApprove.map((item) => item.id)).toEqual(["1"]);
			const forReject = await listApprovalCommentTemplates("reject");
			expect(forReject.map((item) => item.id)).toEqual(["1", "2"]);
		});

		it("extra 不是合法 JSON 时视为全部动作可用", async () => {
			mockGetDictItems.mockResolvedValue({
				records: [row("1", "坏的 extra", "{bad")],
			});
			const templates = await listApprovalCommentTemplates("approve");
			expect(templates[0].actions).toEqual([]);
			expect(templates).toHaveLength(1);
		});

		it("非法动作值被过滤掉", async () => {
			mockGetDictItems.mockResolvedValue({
				records: [
					row("1", "x", JSON.stringify({ actions: ["approve", "nope"] })),
				],
			});
			const templates = await listApprovalCommentTemplates();
			expect(templates[0].actions).toEqual(["approve"]);
		});
	});

	describe("listApprovalCommentTemplatesForAdmin", () => {
		it("包含停用条目并带状态与排序", async () => {
			mockGetDictItems.mockResolvedValue({
				records: [row("1", "同意", null, "disabled", 5)],
			});
			const rows = await listApprovalCommentTemplatesForAdmin();
			expect(rows).toEqual([
				{
					id: "1",
					text: "同意",
					actions: [],
					status: "disabled",
					sortOrder: 5,
				},
			]);
			expect(mockGetDictItems).toHaveBeenCalledWith(
				expect.objectContaining({
					sortField: "sortOrder",
					sortOrder: "ascend",
				}),
			);
		});
	});

	describe("写入口", () => {
		it("新建时把正文写入 label、动作写入 extra", async () => {
			mockCreateItem.mockResolvedValue({ id: "1" });
			await createApprovalCommentTemplate({
				text: "材料不全",
				actions: ["reject", "return"],
			});
			expect(mockCreateItem).toHaveBeenCalledWith(
				expect.objectContaining({
					dictSlug: APPROVAL_COMMENT_DICT_SLUG,
					label: "材料不全",
					extraType: "json",
					extra: JSON.stringify({ actions: ["reject", "return"] }),
				}),
			);
			expect(mockCreateItem.mock.calls[0][0].value).toMatch(/^comment_/);
		});

		it("修改只动正文与动作", async () => {
			mockUpdateItem.mockResolvedValue(true);
			await expect(
				updateApprovalCommentTemplate({
					id: "1",
					text: "改过的意见",
					actions: ["approve"],
				}),
			).resolves.toBe(true);
			expect(mockUpdateItem).toHaveBeenCalledWith("1", {
				label: "改过的意见",
				extra: JSON.stringify({ actions: ["approve"] }),
			});
		});

		it("启停映射为字典状态", async () => {
			mockSetStatus.mockResolvedValue(true);
			await setApprovalCommentTemplateStatus("1", false);
			expect(mockSetStatus).toHaveBeenCalledWith("1", "disabled");
			await setApprovalCommentTemplateStatus("1", true);
			expect(mockSetStatus).toHaveBeenCalledWith("1", "active");
		});

		it("删除委托字典服务", async () => {
			mockDeleteItem.mockResolvedValue(true);
			await expect(deleteApprovalCommentTemplate("1")).resolves.toBe(true);
			expect(mockDeleteItem).toHaveBeenCalledWith("1");
		});
	});
});
