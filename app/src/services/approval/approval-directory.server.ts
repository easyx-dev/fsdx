/**
 * 审批配置页的数据通道：用户 / 角色 / 部门树检索与主体字段契约
 *
 * 门户编排器不能直接调管理端 SFn（admin 守卫），这里提供按审批管理权限收口的查询，
 * 并把主体字段清单交给画布做条件与可写字段的候选值。
 */

import type { FlowFieldDescriptor } from "@fsdx/approval/schema";
import { getClientOrgTree } from "#/services/client-dept/client-dept.server";
import { getAllClientRoles } from "#/services/client-role/client-role.server";
import { getClientUserList } from "#/services/client-user/client-user.server";
import { getPublishedFormDefinition } from "#/services/form-engine/form-definition.server";
import { APPROVAL_SUBJECT_TYPES } from "./approval.constants";
import { describeApprovalSubject } from "./approval-subject.server";

/** 用户选项（编排器审批人选择用） */
export interface ApprovalUserOption {
	id: string;
	username: string;
	deptNames: string[];
}

/** 角色选项 */
export interface ApprovalRoleOption {
	id: string;
	name: string;
}

/** 部门节点（含负责人，供「部门负责人」规则展示） */
export interface ApprovalDeptNode {
	id: string;
	name: string;
	leaderUserId: string | null;
	leaderName: string | null;
	children: ApprovalDeptNode[];
}

/** 按关键词检索用户（最多 20 条，仅在用账号） */
export async function searchApprovalUsers(
	keyword?: string,
): Promise<ApprovalUserOption[]> {
	const result = await getClientUserList({
		keyword: keyword?.trim() || undefined,
		page: 1,
		pageSize: 20,
	});
	return result.records
		.filter((record) => record.status === "active")
		.map((record) => ({
			id: record.id,
			username: record.username,
			deptNames: record.deptNames,
		}));
}

/** 角色下拉（全量，投影 id/name） */
export async function listApprovalRoles(): Promise<ApprovalRoleOption[]> {
	const roles = await getAllClientRoles();
	return roles.map((role) => ({ id: role.id, name: role.name }));
}

/** 组织 → 部门树（只保留选择器所需字段） */
export async function getApprovalDeptTree(): Promise<ApprovalDeptNode[]> {
	const tree = await getClientOrgTree();
	const mapDept = (node: {
		id: string;
		name: string;
		leaderUserId: string | null;
		leaderName: string | null;
		children: unknown[];
	}): ApprovalDeptNode => ({
		id: node.id,
		name: node.name,
		leaderUserId: node.leaderUserId,
		leaderName: node.leaderName,
		children: (node.children as (typeof node)[]).map(mapDept),
	});
	return tree.map(mapDept);
}

/**
 * 主体字段契约：条件与可写字段的候选依据
 *
 * 绑定的 subjectId 是表单**定义** id（不是实例 id），因此表单场景直接读定义 schema；
 * 其它主体才走适配器（实例）描述。
 */
export async function getApprovalSubjectFields(input: {
	subjectType: string;
	subjectId: string;
}): Promise<FlowFieldDescriptor[]> {
	if (input.subjectType === APPROVAL_SUBJECT_TYPES.FORM_INSTANCE) {
		const definition = await getPublishedFormDefinition(input.subjectId);
		if (!definition) throw new Error("表单不存在或未发布");
		return definition.schema.fields
			.filter((field) => !field.children)
			.map((field) => ({
				key: field.key,
				label: field.label ?? field.key,
				type: field.type,
			}));
	}
	const snapshot = await describeApprovalSubject(
		input.subjectType,
		input.subjectId,
	);
	return snapshot.fields;
}
