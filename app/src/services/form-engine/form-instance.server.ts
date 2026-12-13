/**
 * 表单实例：草稿保存、提交、修订、查询与删除
 *
 * **`submitFormInstance()` 是唯一提交入口**——序列号生成、引用快照冻结、修订落库、
 * 待办生成与自动化触发的挂载点都在这里。将来接审批时，只需在此处改为「提交即发起流程」，
 * 调用方（SFn / 未来的开放 API）无需改动。
 *
 * 调用者上下文（actor / person / fieldAccess）一律显式传入，不读 cookie 与全局态，
 * 这样开放 API 场景可复用同一入口。
 */

import type {
	FieldAccess,
	FormSchema,
	JsonValue,
	PersonContext,
	RefSnapshotMap,
} from "@fsdx/form-engine/schema";
import { and, eq, isNull } from "drizzle-orm";
import { type Db, db, type Tx } from "#/db/index";
import { type FormInstanceStatus, formInstance } from "#/db/schema";
import {
	buildRefSnapshot,
	initialInstanceData,
	validateInstanceData,
} from "./form-data.server";
import {
	assertFormDefinitionExists,
	type FormDefinitionRecord,
} from "./form-definition.server";
import {
	resolveReferenceLabels,
	validateReferences,
} from "./form-reference.server";
import { appendRevision } from "./form-revision.server";
import { nextSerialNo } from "./form-serial.server";

/** 操作者上下文 */
export interface FormActor {
	userId: string;
	kind: "admin" | "client";
}

/** 实例记录（对外形态，不含 deletedAt） */
export interface FormInstanceRecord {
	id: string;
	definitionId: string;
	definitionVersion: number;
	schemaSnapshot: FormSchema;
	data: Record<string, JsonValue>;
	refSnapshot: RefSnapshotMap | null;
	status: FormInstanceStatus;
	submitterId: string;
	submitterKind: "client" | "admin";
	submittedAt: Date | null;
	aiPending: boolean;
	createdAt: Date;
	updatedAt: Date;
}

const instanceSafeCols = {
	id: formInstance.id,
	definitionId: formInstance.definitionId,
	definitionVersion: formInstance.definitionVersion,
	schemaSnapshot: formInstance.schemaSnapshot,
	data: formInstance.data,
	refSnapshot: formInstance.refSnapshot,
	status: formInstance.status,
	submitterId: formInstance.submitterId,
	submitterKind: formInstance.submitterKind,
	submittedAt: formInstance.submittedAt,
	aiPending: formInstance.aiPending,
	createdAt: formInstance.createdAt,
	updatedAt: formInstance.updatedAt,
};

/** 提交/保存时共享的注入能力 */
export interface InstanceWriteOptions {
	person?: PersonContext;
	/** 字段级权限：非可写字段的提交值会被剔除 */
	fieldAccess?: Readonly<Record<string, FieldAccess>>;
	/** 提交流程完成后的钩子（待办生成、自动化触发挂载点） */
	onSubmitted?: (instance: FormInstanceRecord) => Promise<void>;
	/** 事务执行器：审批节点改字段时与流程推进同事务 */
	executor?: Db | Tx;
}

/** 校验失败时抛出可读的多行错误 */
function throwValidationErrors(
	issues: Array<{ fieldKey: string; message: string }>,
): never {
	throw new Error(
		`数据校验未通过：\n${issues
			.map((issue) => `${issue.fieldKey || "表单"}：${issue.message}`)
			.join("\n")}`,
	);
}

/** 是否存在 AI 字段（决定是否打上待生成标记） */
function hasAiFields(schema: FormSchema): boolean {
	const walk = (fields: FormSchema["fields"]): boolean =>
		fields.some(
			(field) =>
				field.type === "ai" || (field.children ? walk(field.children) : false),
		);
	return walk(schema.fields);
}

/** 保存草稿：允许不完整数据，不做必填校验、不写修订、不冻结快照 */
export async function saveFormInstanceDraft(
	input: { definitionId: string; id?: string; data: Record<string, JsonValue> },
	actor: FormActor,
): Promise<FormInstanceRecord> {
	const definition = await assertFormDefinitionExists(input.definitionId);
	const { data } = await validateInstanceData(definition.schema, input.data);

	if (input.id) {
		const existing = await getOwnedDraftInstance(input.id, actor);
		const [updated] = await db
			.update(formInstance)
			.set({ data, updatedAt: new Date() })
			.where(eq(formInstance.id, existing.id))
			.returning(instanceSafeCols);
		return updated;
	}

	const [created] = await db
		.insert(formInstance)
		.values({
			definitionId: definition.id,
			definitionVersion: definition.version,
			schemaSnapshot: definition.schema,
			data,
			status: "draft",
			submitterId: actor.userId,
			submitterKind: actor.kind,
		})
		.returning(instanceSafeCols);
	return created;
}

/**
 * 提交实例（唯一提交入口）
 *
 * 处理顺序：校验 → 取号 → 冻结引用快照 → 落实例与修订 → 打 AI 待生成标记 → 回调钩子。
 * 校验不通过时不落任何数据，错误信息按字段逐条返回。
 */
export async function submitFormInstance(
	input: { definitionId: string; id?: string; data: Record<string, JsonValue> },
	actor: FormActor,
	options: InstanceWriteOptions = {},
): Promise<FormInstanceRecord> {
	const definition = await assertFormDefinitionExists(input.definitionId);

	const validated = await validateInstanceData(definition.schema, input.data, {
		person: options.person,
		fieldAccess: options.fieldAccess,
		validateReference: validateReferences,
	});
	if (validated.issues.length > 0) throwValidationErrors(validated.issues);

	const data = { ...validated.data };

	// 单据编号：仅在新建时取号，避免修改单据时重号
	const serialRule = definition.schema.serial;
	if (!input.id && serialRule?.fieldKey) {
		const serialNo = await nextSerialNo(definition.id, serialRule);
		data[serialRule.fieldKey] = serialNo;
	}

	const refSnapshot = await buildRefSnapshot(
		definition.schema,
		data,
		resolveReferenceLabels,
	);
	const aiPending = hasAiFields(definition.schema);
	const now = new Date();

	let record: FormInstanceRecord;
	if (input.id) {
		const existing = await getFormInstance(input.id);
		if (!existing) throw new Error("实例不存在或已删除");
		if (existing.status !== "draft" && existing.status !== "submitted") {
			throw new Error("当前状态不允许重复提交，请使用修改/重提入口");
		}
		const [updated] = await db
			.update(formInstance)
			.set({
				data,
				refSnapshot,
				status: "submitted",
				submittedAt: existing.submittedAt ?? now,
				aiPending,
				updatedAt: now,
			})
			.where(eq(formInstance.id, input.id))
			.returning(instanceSafeCols);
		record = updated;
	} else {
		const [created] = await db
			.insert(formInstance)
			.values({
				definitionId: definition.id,
				definitionVersion: definition.version,
				schemaSnapshot: definition.schema,
				data,
				refSnapshot,
				status: "submitted",
				submitterId: actor.userId,
				submitterKind: actor.kind,
				submittedAt: now,
				aiPending,
			})
			.returning(instanceSafeCols);
		record = created;
	}

	await appendRevision({
		instanceId: record.id,
		data,
		refSnapshot,
		changedBy: actor.userId,
		changedByKind: actor.kind,
		source: "submit",
	});
	await options.onSubmitted?.(record);
	return record;
}

/**
 * 修订已提交实例：每次修改落一条新修订
 * 定义快照不更新——历史单据永远按提交时的定义解释；若定义已改版，
 * 修改后的数据仍以旧快照校验（这是「历史不变形」的必然代价，需在界面上提示用户）
 */
export async function reviseFormInstance(
	input: { id: string; data: Record<string, JsonValue> },
	actor: FormActor,
	options: InstanceWriteOptions = {},
): Promise<FormInstanceRecord> {
	const executor = options.executor ?? db;
	const existing = await getFormInstance(input.id, executor);
	if (!existing) throw new Error("实例不存在或已删除");
	// 草稿走专用保存接口；submitted 为无审批流终态，approving / returned 允许继续修改
	if (existing.status === "draft") {
		throw new Error("草稿请使用保存草稿接口");
	}
	if (
		existing.status !== "submitted" &&
		existing.status !== "approving" &&
		existing.status !== "returned"
	) {
		throw new Error("当前状态不允许修改该记录");
	}

	const validated = await validateInstanceData(
		existing.schemaSnapshot,
		input.data,
		{
			person: options.person,
			fieldAccess: options.fieldAccess,
			validateReference: validateReferences,
		},
	);
	if (validated.issues.length > 0) throwValidationErrors(validated.issues);

	const refSnapshot = await buildRefSnapshot(
		existing.schemaSnapshot,
		validated.data,
		resolveReferenceLabels,
	);

	const [updated] = await executor
		.update(formInstance)
		.set({
			data: validated.data,
			refSnapshot,
			aiPending: hasAiFields(existing.schemaSnapshot),
			updatedAt: new Date(),
		})
		.where(eq(formInstance.id, input.id))
		.returning(instanceSafeCols);

	await appendRevision(
		{
			instanceId: updated.id,
			data: validated.data,
			refSnapshot,
			changedBy: actor.userId,
			changedByKind: actor.kind,
			source: "edit",
		},
		executor,
	);
	return updated;
}

/** 取实例（不含软删；可传入事务执行器保证与审批推进同事务读取） */
export async function getFormInstance(
	id: string,
	executor: Db | Tx = db,
): Promise<FormInstanceRecord | null> {
	const [record] = await executor
		.select(instanceSafeCols)
		.from(formInstance)
		.where(and(eq(formInstance.id, id), isNull(formInstance.deletedAt)))
		.limit(1);
	return record ?? null;
}

/** 取本人草稿：草稿只能由提交者本人续填 */
async function getOwnedDraftInstance(
	id: string,
	actor: FormActor,
): Promise<FormInstanceRecord> {
	const instance = await getFormInstance(id);
	if (!instance) throw new Error("实例不存在或已删除");
	if (instance.status !== "draft")
		throw new Error("该实例已提交，不能再作为草稿保存");
	if (instance.submitterId !== actor.userId) {
		throw new Error("只能续填自己创建的草稿");
	}
	return instance;
}

/** 软删除实例（保留修订记录） */
export async function deleteFormInstance(id: string): Promise<boolean> {
	const existing = await getFormInstance(id);
	if (!existing) throw new Error("实例不存在或已删除");
	await db
		.update(formInstance)
		.set({ deletedAt: new Date() })
		.where(eq(formInstance.id, id));
	return true;
}

/** 新建实例时的空白数据（供前端「新建」直接渲染） */
export function blankInstanceData(definition: FormDefinitionRecord) {
	return initialInstanceData(definition.schema);
}
