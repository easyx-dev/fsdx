/**
 * news 主体适配器：证明审批引擎与业务表解耦
 *
 * 新闻只读参与审批：详情取标题与摘要，通过后上架；节点可写字段不开放。
 */

import { and, eq, isNull } from "drizzle-orm";
import { db } from "#/db/index";
import { news } from "#/db/schema";
import { APPROVAL_SUBJECT_TYPES } from "../approval.constants";
import type {
	ApprovalSubjectAdapter,
	ApprovalSubjectSnapshot,
} from "../approval-subject.server";

export const newsApprovalAdapter: ApprovalSubjectAdapter = {
	type: APPROVAL_SUBJECT_TYPES.NEWS,
	writable: false,

	async describe(subjectId: string): Promise<ApprovalSubjectSnapshot> {
		const [row] = await db
			.select()
			.from(news)
			.where(and(eq(news.id, subjectId), isNull(news.deletedAt)))
			.limit(1);
		if (!row) throw new Error("新闻不存在或已删除");
		return {
			title: row.title,
			url: `/news/${row.slug}`,
			values: {
				title: row.title,
				description: row.description ?? "",
				isPublished: row.isPublished,
			},
			fields: [
				{ key: "title", label: "标题", type: "text" },
				{ key: "description", label: "摘要", type: "textarea" },
				{ key: "isPublished", label: "已上架", type: "switch" },
			],
		};
	},

	async applyOutcome(subjectId, outcome, context) {
		if (outcome !== "approved") return;
		const executor = context.executor ?? db;
		await executor
			.update(news)
			.set({
				isPublished: true,
				publishedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(eq(news.id, subjectId));
	},
};
