/**
 * 员工门户（客户端用户）的表单入口：读取、草稿、提交、打印
 *
 * 与管理端的差异只有两处，其余全部复用同一套表单引擎：
 * 1. **操作者来自客户端认证**：actor.kind = "client"，并按 client_role 计算字段权限与数据范围；
 * 2. **可见性收紧**：本人提交、本人为负责人（ownerFieldKey）、或命中数据范围才可读，
 *    其余一律拒绝（不依赖前端隐藏，服务端是唯一权威）。
 *
 * 字段级权限同样在服务端裁剪：hidden 字段不出现在列表标题、详情数据与打印内容里。
 */

import {
	type DataScopeCondition,
	type FieldAccess,
	type FormSchema,
	type JsonValue,
	matchesDataScope,
	type RefOption,
	type RefSnapshotMap,
} from "@fsdx/form-engine/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	clientUser,
	clientUserDept,
	formDefinition,
	formDefinitionDraft,
	formDefinitionVersion,
} from "#/db/schema";
import { APPROVAL_SUBJECT_TYPES } from "#/services/approval/approval.constants";
import {
	getApprovalInstanceBySubject,
	resubmitApprovalInstance,
} from "#/services/approval/approval-instance.server";
import { getClientDeptSubtreeIds } from "#/services/client-dept/client-dept.server";
import { notDeleted } from "#/shared-services/query/query-utils.server";
import {
	getPublishedFormDefinition,
	listPublishedFormDefinitions,
} from "./form-definition.server";
import { resolveDerivedValues } from "./form-derived.server";
import { extractTitle, handleInstanceSubmitted } from "./form-hooks.server";
import {
	blankInstanceData,
	type FormInstanceRecord,
	getFormInstance,
	reviseFormInstance,
	saveFormInstanceDraft,
	submitFormInstance,
} from "./form-instance.server";
import {
	type ActorContext,
	resolveDataScope,
	resolveFieldAccessMap,
} from "./form-permission.server";
import { renderInstancePrintHtml } from "./form-print.server";
import { listOwnInstances } from "./form-query.server";

/** 生成客户端操作者上下文（角色、主部门、部门子树、直属上级） */
export async function resolveClientFormActor(
	userId: string,
): Promise<ActorContext> {
	const [user] = await db
		.select({
			roleIds: clientUser.clientRoleIds,
			leaderId: clientUser.leaderUserId,
		})
		.from(clientUser)
		.where(and(eq(clientUser.id, userId), isNull(clientUser.deletedAt)))
		.limit(1);
	if (!user) throw new Error("用户不存在或已删除");

	const [primary] = await db
		.select({ deptId: clientUserDept.deptId })
		.from(clientUserDept)
		.where(
			and(
				eq(clientUserDept.userId, userId),
				eq(clientUserDept.isPrimary, true),
			),
		)
		.limit(1);

	const primaryDeptId = primary?.deptId;
	const deptIds = primaryDeptId
		? await getClientDeptSubtreeIds(primaryDeptId)
		: undefined;

	return {
		userId,
		roleIds: user.roleIds ?? [],
		primaryDeptId,
		deptIds,
		leaderId: user.leaderId ?? undefined,
	};
}

/** 记录里的 ownerFieldKey 是否指向该用户（兼容单值与多值引用） */
function isOwner(
	data: Readonly<Record<string, unknown>> | null | undefined,
	fieldKey: string | undefined,
	userId: string,
): boolean {
	if (!fieldKey || !data) return false;
	const value = data[fieldKey];
	if (value === userId) return true;
	return Array.isArray(value) && (value as readonly unknown[]).includes(userId);
}

/**
 * 纯函数可见性判定
 * 本人提交或本人为负责人时始终可见；其余依赖数据范围条件（null 表示无范围配置，不放行他人数据）
 */
export function isClientInstanceVisible(args: {
	instance: Pick<FormInstanceRecord, "submitterId" | "data">;
	schema: FormSchema;
	actor: Pick<ActorContext, "userId">;
	condition?: DataScopeCondition | null;
	/** 提交人的主部门（数据范围为部门类条件时由调用方补齐） */
	submitterDeptId?: string | null;
}): boolean {
	const { instance, schema, actor, condition, submitterDeptId } = args;
	if (instance.submitterId === actor.userId) return true;
	if (isOwner(instance.data, schema.ownerFieldKey, actor.userId)) return true;
	if (!condition) return false;
	return matchesDataScope(condition, {
		submitterId: instance.submitterId,
		submitterDeptId,
		data: instance.data,
	});
}

/** 按字段权限剔除 hidden 字段（详情与打印共用） */
export function stripHiddenFields(
	data: Record<string, JsonValue>,
	fieldAccess: Record<string, FieldAccess>,
): Record<string, JsonValue> {
	const stripped = { ...data };
	for (const [key, level] of Object.entries(fieldAccess)) {
		if (level === "hidden") delete stripped[key];
	}
	return stripped;
}

/** 取提交人的主部门（仅数据范围含部门分支时才查询） */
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

/** 记录可见性（含数据范围解析）：不可见直接抛错，调用方无需重复判断 */
async function assertClientCanRead(
	instance: FormInstanceRecord,
	actor: ActorContext,
): Promise<void> {
	const schema = instance.schemaSnapshot;
	const mine =
		instance.submitterId === actor.userId ||
		isOwner(instance.data, schema.ownerFieldKey, actor.userId);
	if (mine) return;

	const condition = await resolveDataScope({
		definitionId: instance.definitionId,
		schema,
		actor,
	});
	const needsDept =
		condition.kind === "anyOf" &&
		condition.clauses.some((clause) => clause.kind === "submitterDept");
	const submitterDeptId = needsDept
		? await getPrimaryDeptId(instance.submitterId)
		: null;
	if (
		isClientInstanceVisible({
			instance,
			schema,
			actor,
			condition,
			submitterDeptId,
		})
	) {
		return;
	}
	throw new Error("无权查看该记录");
}

/** 门户表单中心：已发布表单清单 */
export async function listPortalForms(keyword?: string) {
	return listPublishedFormDefinitions(keyword);
}

/** 填写页初始化：已发布定义 + 空白数据 + 当前用户的字段权限 */
export async function getPortalFormInit(args: {
	definitionId: string;
	userId: string;
}) {
	const definition = await getPublishedFormDefinition(args.definitionId);
	if (!definition) throw new Error("表单不存在或未发布");
	const actor = await resolveClientFormActor(args.userId);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: definition.id,
		roleIds: actor.roleIds,
	});
	return {
		definition,
		blankData: blankInstanceData(definition),
		fieldAccess,
	};
}

/** 续填草稿：仅本人的草稿，返回数据与字段权限 */
export async function getPortalDraft(args: {
	instanceId: string;
	userId: string;
}) {
	const instance = await getFormInstance(args.instanceId);
	if (!instance) throw new Error("记录不存在或已删除");
	if (instance.submitterId !== args.userId)
		throw new Error("只能续填自己的草稿");
	if (instance.status !== "draft")
		throw new Error("该记录已提交，不能继续填写");

	const actor = await resolveClientFormActor(args.userId);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: instance.definitionId,
		roleIds: actor.roleIds,
	});
	return { instance, fieldAccess };
}

/** 校验可写草稿：归属、状态与定义一致（避免用 A 表单的定义改写 B 表单的实例） */
async function assertOwnDraft(args: {
	instanceId: string;
	definitionId: string;
	userId: string;
}): Promise<void> {
	const existing = await getFormInstance(args.instanceId);
	if (!existing) throw new Error("记录不存在或已删除");
	if (existing.submitterId !== args.userId)
		throw new Error("只能修改自己的草稿");
	if (existing.status !== "draft")
		throw new Error("该记录已提交，不能再作为草稿保存");
	if (existing.definitionId !== args.definitionId) {
		throw new Error("记录与表单不匹配");
	}
}

/** 保存草稿：hidden 字段的值不落库（防止绕过界面写入被隐藏的字段） */
export async function saveClientDraft(args: {
	definitionId: string;
	id?: string;
	data: Record<string, JsonValue>;
	userId: string;
}): Promise<FormInstanceRecord> {
	// 已发布是客户端可见的前提：未发布表单不可被猜 id 后写入
	if (!(await getPublishedFormDefinition(args.definitionId))) {
		throw new Error("表单不存在或未发布");
	}
	if (args.id) {
		await assertOwnDraft({
			instanceId: args.id,
			definitionId: args.definitionId,
			userId: args.userId,
		});
	}
	const actor = await resolveClientFormActor(args.userId);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: args.definitionId,
		roleIds: actor.roleIds,
	});
	return saveFormInstanceDraft(
		{
			definitionId: args.definitionId,
			id: args.id,
			data: stripHiddenFields(args.data, fieldAccess),
		},
		{ userId: args.userId, kind: "client" },
	);
}

/** 提交表单：唯一提交入口在服务层，这里只补客户端归属校验与权限上下文 */
export async function submitClientForm(args: {
	definitionId: string;
	id?: string;
	data: Record<string, JsonValue>;
	userId: string;
}): Promise<FormInstanceRecord> {
	// 同上：提交同样只能针对已发布表单
	if (!(await getPublishedFormDefinition(args.definitionId))) {
		throw new Error("表单不存在或未发布");
	}
	if (args.id) {
		await assertOwnDraft({
			instanceId: args.id,
			definitionId: args.definitionId,
			userId: args.userId,
		});
	}
	const actor = await resolveClientFormActor(args.userId);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: args.definitionId,
		roleIds: actor.roleIds,
	});

	const record = await submitFormInstance(
		{ definitionId: args.definitionId, id: args.id, data: args.data },
		{ userId: args.userId, kind: "client" },
		{
			fieldAccess,
			person: {
				userId: args.userId,
				deptId: actor.primaryDeptId,
				leaderId: actor.leaderId,
			},
		},
	);
	await handleInstanceSubmitted({
		instance: record,
		definitionId: args.definitionId,
		schema: record.schemaSnapshot,
		trigger: args.id ? "on_update" : "on_create",
		changedFields: Object.keys(args.data),
		actor,
	});
	// 审批启动会把实例改成 approving；返回最新快照，避免前端拿到提交前的 submitted
	return (await getFormInstance(record.id)) ?? record;
}

/** 批量取定义名与 schema（列表补标题、详情补表单名；优先发布版，其次草稿） */
async function loadDefinitions(ids: string[]) {
	if (ids.length === 0)
		return new Map<string, { name: string; schema: FormSchema }>();
	const schemaColumn = sql<FormSchema | null>`coalesce(${formDefinitionVersion.schema}, ${formDefinitionDraft.schema})`;
	const rows = await db
		.select({
			id: formDefinition.id,
			name: formDefinition.name,
			schema: schemaColumn,
		})
		.from(formDefinition)
		.leftJoin(
			formDefinitionVersion,
			eq(formDefinition.publishedVersionId, formDefinitionVersion.id),
		)
		.leftJoin(
			formDefinitionDraft,
			eq(formDefinitionDraft.definitionId, formDefinition.id),
		)
		.where(
			and(
				inArray(formDefinition.id, ids),
				notDeleted(formDefinition.deletedAt),
			),
		);
	const table = new Map<string, { name: string; schema: FormSchema }>();
	for (const row of rows) {
		if (row.schema) table.set(row.id, { name: row.name, schema: row.schema });
	}
	return table;
}

/**
 * 我的数据：仅本人提交的记录
 * 标题按定义的 titleFieldKey 取；该字段被 hidden 时回退为「记录 xxxx」，避免泄露
 */
export async function listClientInstances(args: {
	userId: string;
	definitionId?: string;
	page?: number;
	pageSize?: number;
}) {
	const actor = await resolveClientFormActor(args.userId);
	const result = await listOwnInstances({
		submitterId: args.userId,
		definitionId: args.definitionId,
		page: args.page,
		pageSize: args.pageSize,
	});

	const definitions = await loadDefinitions([
		...new Set(result.records.map((record) => record.definitionId)),
	]);
	const accessByDefinition = new Map<string, Record<string, FieldAccess>>();
	for (const definitionId of definitions.keys()) {
		accessByDefinition.set(
			definitionId,
			await resolveFieldAccessMap({ definitionId, roleIds: actor.roleIds }),
		);
	}

	const records = result.records.map((record) => {
		const definition = definitions.get(record.definitionId);
		const schema = definition?.schema;
		const fieldAccess = accessByDefinition.get(record.definitionId) ?? {};
		const titleKey = schema?.titleFieldKey;
		const titleHidden = titleKey ? fieldAccess[titleKey] === "hidden" : false;
		const title =
			schema && !titleHidden
				? extractTitle(schema, record.data, record.id)
				: `记录 ${record.id.slice(0, 8)}`;
		return {
			...record,
			definitionName: definition?.name ?? "表单",
			title,
		};
	});

	return { ...result, records };
}

/** 详情：可见性校验 + 派生值 + hidden 字段剔除 + 快照标签 */
export async function getClientInstanceDetail(args: {
	instanceId: string;
	userId: string;
}) {
	const instance = await getFormInstance(args.instanceId);
	if (!instance) throw new Error("记录不存在或已删除");
	const actor = await resolveClientFormActor(args.userId);
	await assertClientCanRead(instance, actor);

	const fieldAccess = await resolveFieldAccessMap({
		definitionId: instance.definitionId,
		roleIds: actor.roleIds,
	});
	const [derived] = await resolveDerivedValues(instance.schemaSnapshot, [
		instance.data,
	]);
	const merged = {
		...instance.data,
		...((derived ?? {}) as Record<string, JsonValue>),
	};
	const [definition] = await db
		.select({ name: formDefinition.name })
		.from(formDefinition)
		.where(eq(formDefinition.id, instance.definitionId))
		.limit(1);

	const refLabels: Record<string, string> = {};
	for (const entries of Object.values(
		(instance.refSnapshot ?? {}) as RefSnapshotMap,
	)) {
		for (const entry of entries as RefOption[]) {
			refLabels[entry.refId] = entry.label;
		}
	}

	return {
		instance: { ...instance, data: stripHiddenFields(merged, fieldAccess) },
		fieldAccess,
		definitionName: definition?.name ?? "表单",
		refLabels,
	};
}

/** 打印：与详情同一套可见性与字段裁剪，渲染仍是后端无关的纯函数 HTML */
export async function renderClientPrint(args: {
	instanceId: string;
	userId: string;
	templateId?: string;
}) {
	const instance = await getFormInstance(args.instanceId);
	if (!instance) throw new Error("记录不存在或已删除");
	const actor = await resolveClientFormActor(args.userId);
	await assertClientCanRead(instance, actor);

	const fieldAccess = await resolveFieldAccessMap({
		definitionId: instance.definitionId,
		roleIds: actor.roleIds,
	});
	const printable = {
		...instance,
		data: stripHiddenFields(instance.data, fieldAccess),
	};
	return renderInstancePrintHtml({
		instance: printable,
		templateId: args.templateId,
	});
}

/** 校验「可编辑的退回单」：本人、状态为退回/撤回 */
async function assertOwnReturned(args: {
	instanceId: string;
	definitionId: string;
	userId: string;
}): Promise<FormInstanceRecord> {
	const existing = await getFormInstance(args.instanceId);
	if (!existing) throw new Error("记录不存在或已删除");
	if (existing.submitterId !== args.userId) {
		throw new Error("只能修改自己的记录");
	}
	if (existing.status !== "returned") {
		throw new Error("该记录不在「退回修改」状态");
	}
	if (existing.definitionId !== args.definitionId) {
		throw new Error("记录与表单不匹配");
	}
	return existing;
}

/** 退回单编辑页初始化：记录 + 字段权限（hidden 字段不下发） */
export async function getPortalReturnedForm(args: {
	instanceId: string;
	userId: string;
}) {
	const instance = await getFormInstance(args.instanceId);
	if (!instance) throw new Error("记录不存在或已删除");
	if (instance.submitterId !== args.userId) {
		throw new Error("只能查看自己的记录");
	}
	if (instance.status !== "returned") {
		throw new Error("该记录不在「退回修改」状态");
	}
	const actor = await resolveClientFormActor(args.userId);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: instance.definitionId,
		roleIds: actor.roleIds,
	});
	return { instance, fieldAccess };
}

/** 保存退回单的修改（不重新提交） */
export async function savePortalReturnedForm(args: {
	instanceId: string;
	definitionId: string;
	data: Record<string, JsonValue>;
	userId: string;
}): Promise<FormInstanceRecord> {
	await assertOwnReturned(args);
	const actor = await resolveClientFormActor(args.userId);
	const fieldAccess = await resolveFieldAccessMap({
		definitionId: args.definitionId,
		roleIds: actor.roleIds,
	});
	return reviseFormInstance(
		{ id: args.instanceId, data: stripHiddenFields(args.data, fieldAccess) },
		{ userId: args.userId, kind: "client" },
		{ fieldAccess },
	);
}

/**
 * 退回单重新提交：先落修改，再让同一审批实例 round+1 从开始节点重走
 * 这是「复用同一实例」的入口：不新建审批单据，时间线跨轮完整。
 */
export async function submitPortalReturnedForm(args: {
	instanceId: string;
	definitionId: string;
	data: Record<string, JsonValue>;
	userId: string;
}): Promise<FormInstanceRecord> {
	await savePortfolioReturnedGuard(args);
	const instance = await savePortalReturnedForm(args);
	const approval = await getApprovalInstanceBySubject({
		subjectType: APPROVAL_SUBJECT_TYPES.FORM_INSTANCE,
		subjectId: args.instanceId,
	});
	if (!approval) throw new Error("未找到对应的审批单据");
	await resubmitApprovalInstance({
		instanceId: approval.id,
		actorId: args.userId,
	});
	// 重提后审批侧会把单据置回 approving，返回最新记录避免前端拿到 returned
	return (await getFormInstance(args.instanceId)) ?? instance;
}

/** 重提前的归属与状态校验（与保存同一口径） */
async function savePortfolioReturnedGuard(args: {
	instanceId: string;
	definitionId: string;
	userId: string;
}): Promise<void> {
	await assertOwnReturned(args);
}
