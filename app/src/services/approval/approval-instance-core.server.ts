/**
 * 审批实例的基础读取：行类型、单条读取、主体最近一条与流程快照解析
 *
 * 最底层模块，被进度投影、状态流转与列表查询共用，自身不反向依赖它们。
 */

import {
	type ApprovalFlowConfig,
	parseApprovalFlow,
} from "@fsdx/approval/schema";
import { and, desc, eq } from "drizzle-orm";
import { db } from "#/db/index";
import { approvalInstance } from "#/db/schema";

/** 实例记录类型 */
export type ApprovalInstanceRow = typeof approvalInstance.$inferSelect;

/** 取实例（未删除） */
export async function getApprovalInstanceRow(
	id: string,
): Promise<ApprovalInstanceRow | null> {
	const [row] = await db
		.select()
		.from(approvalInstance)
		.where(eq(approvalInstance.id, id))
		.limit(1);
	return row ?? null;
}

/** 取主体最近一条审批单据（退回后重提需要沿用同一实例） */
export async function getApprovalInstanceBySubject(input: {
	subjectType: string;
	subjectId: string;
}): Promise<ApprovalInstanceRow | null> {
	const [row] = await db
		.select()
		.from(approvalInstance)
		.where(
			and(
				eq(approvalInstance.subjectType, input.subjectType),
				eq(approvalInstance.subjectId, input.subjectId),
			),
		)
		.orderBy(desc(approvalInstance.createdAt))
		.limit(1);
	return row ?? null;
}

/** 校验并取流程快照（外界需要复用同一口径） */
export function parseFlowSnapshot(
	snapshot: ApprovalFlowConfig,
): ApprovalFlowConfig {
	const parsed = parseApprovalFlow(snapshot);
	if (!parsed.ok) throw new Error("流程快照不合法");
	return parsed.config;
}
