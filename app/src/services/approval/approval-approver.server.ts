/**
 * 审批人解析：把节点上的规则解析成具体用户
 *
 * 规则可叠加（同一节点多条规则取并集）。已注销/禁用的用户不参与解析，
 * 解析结果为空由节点策略（skip / error）决定后续行为。
 */

import {
	type ApproverRule,
	evaluateFlowCondition,
} from "@fsdx/approval/schema";
import { toRefIdList } from "@fsdx/form-engine/schema";
import { and, eq } from "drizzle-orm";
import { db } from "#/db/index";
import { type ApprovalSubmitterKind, clientUserDept } from "#/db/schema";
import { getClientDeptLeader } from "#/services/client-dept/client-dept.server";
import {
	getClientUserBriefs,
	getClientUserLeaderIds,
	listClientUsersByRoleIds,
} from "#/services/client-user/client-user.server";
import {
	ensureApprovalSubjectAdapters,
	getApprovalSubjectAdapter,
} from "./approval-subject.server";

/** 解析上下文 */
export interface ApproverContext {
	subjectType: string;
	subjectId: string;
	submitterId: string | null;
	submitterKind: ApprovalSubmitterKind;
	/** 主体当前值域（字段规则 / 字段部门规则使用） */
	values: Record<string, unknown>;
	/** 外部审批人名单（external 规则使用） */
	externalApprovers?: readonly string[];
}

/** 解析结果 */
export interface ResolvedApprovers {
	userIds: string[];
	externalIds: string[];
}

/** 取用户当前主部门（部门负责人规则） */
async function getPrimaryDeptId(userId: string): Promise<string | null> {
	const [row] = await db
		.select({ deptId: clientUserDept.deptId })
		.from(clientUserDept)
		.where(
			and(
				eq(clientUserDept.userId, userId),
				eq(clientUserDept.isPrimary, true),
			),
		)
		.limit(1);
	return row?.deptId ?? null;
}

/** 值域里的字段值 → id 列表（引用字段可能是单值或多值） */
function valueIds(values: Record<string, unknown>, fieldKey: string): string[] {
	return toRefIdList(values[fieldKey]).filter(
		(id) => typeof id === "string" && id.length > 0,
	);
}

/** 过滤掉不存在 / 已注销 / 已禁用的用户 */
async function filterActiveUsers(ids: string[]): Promise<string[]> {
	const unique = [...new Set(ids)];
	if (unique.length === 0) return [];
	const briefs = await getClientUserBriefs(unique, { revealContact: false });
	return unique.filter((id) => {
		const brief = briefs[id];
		return Boolean(brief) && !brief.isDeleted && brief.status === "active";
	});
}

/** 解析单条规则 */
export async function resolveApproverRule(
	rule: ApproverRule,
	context: ApproverContext,
): Promise<ResolvedApprovers> {
	switch (rule.type) {
		case "user":
			return {
				userIds: await filterActiveUsers([...rule.userIds]),
				externalIds: [],
			};
		case "role": {
			const users = await listClientUsersByRoleIds([...rule.roleIds]);
			return { userIds: await filterActiveUsers(users), externalIds: [] };
		}
		case "dept_leader": {
			const deptIds: string[] = [];
			if (rule.dept === "submitter") {
				if (context.submitterId && context.submitterKind === "client") {
					const deptId = await getPrimaryDeptId(context.submitterId);
					if (deptId) deptIds.push(deptId);
				}
			} else if (rule.fieldKey) {
				const adapter = getApprovalSubjectAdapter(context.subjectType);
				const fromAdapter = await adapter?.resolveFieldDepts?.(
					context.subjectId,
					rule.fieldKey,
				);
				deptIds.push(
					...(fromAdapter ?? valueIds(context.values, rule.fieldKey)),
				);
			}
			const leaders: string[] = [];
			for (const deptId of deptIds) {
				const leader = await getClientDeptLeader(deptId);
				if (leader) leaders.push(leader.userId);
			}
			return { userIds: await filterActiveUsers(leaders), externalIds: [] };
		}
		case "submitter_leader": {
			if (!context.submitterId || context.submitterKind !== "client") {
				return { userIds: [], externalIds: [] };
			}
			const leaders = await getClientUserLeaderIds([context.submitterId]);
			const leaderId = leaders[context.submitterId];
			if (!leaderId) return { userIds: [], externalIds: [] };
			return { userIds: await filterActiveUsers([leaderId]), externalIds: [] };
		}
		case "field": {
			await ensureApprovalSubjectAdapters();
			const adapter = getApprovalSubjectAdapter(context.subjectType);
			const fromAdapter = await adapter?.resolveFieldRef?.(
				context.subjectId,
				rule.fieldKey,
			);
			const ids = fromAdapter ?? valueIds(context.values, rule.fieldKey);
			return { userIds: await filterActiveUsers(ids), externalIds: [] };
		}
		case "submitter": {
			if (!context.submitterId || context.submitterKind !== "client") {
				return { userIds: [], externalIds: [] };
			}
			return {
				userIds: await filterActiveUsers([context.submitterId]),
				externalIds: [],
			};
		}
		case "external": {
			return {
				userIds: [],
				externalIds: [...new Set(context.externalApprovers ?? [])],
			};
		}
	}
}

/** 规则级条件：命中才参与解析，使同一节点可按金额/类型选不同审批人 */
function ruleMatches(rule: ApproverRule, context: ApproverContext): boolean {
	if (!rule.condition) return true;
	return evaluateFlowCondition(rule.condition, {
		values: context.values ?? {},
	});
}

/** 解析节点全部规则（条件过滤后取并集、去重） */
export async function resolveApprovers(
	rules: readonly ApproverRule[],
	context: ApproverContext,
): Promise<ResolvedApprovers> {
	const userIds = new Set<string>();
	const externalIds = new Set<string>();
	for (const rule of rules) {
		if (!ruleMatches(rule, context)) continue;
		const resolved = await resolveApproverRule(rule, context);
		for (const id of resolved.userIds) userIds.add(id);
		for (const id of resolved.externalIds) externalIds.add(id);
	}
	return { userIds: [...userIds], externalIds: [...externalIds] };
}

/** 解析预览：编排器「试运行」与绑定页校验用 */
export async function previewApprovers(
	rules: readonly ApproverRule[],
	context: ApproverContext,
): Promise<{
	userIds: string[];
	names: string[];
	externalIds: string[];
}> {
	const resolved = await resolveApprovers(rules, context);
	const briefs = await getClientUserBriefs(resolved.userIds, {
		revealContact: false,
	});
	return {
		userIds: resolved.userIds,
		names: resolved.userIds.map((id) => briefs[id]?.username ?? id),
		externalIds: resolved.externalIds,
	};
}
