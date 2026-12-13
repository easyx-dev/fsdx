/**
 * 跨表单编排：源单据终态后自动发起目标单据
 *
 * 规则匹配 → 幂等占位（approval_chain_run 的 (源实例, 规则) 唯一键）→ 由目标主体适配器
 * 创建单据 → 在目标单据上发起审批。整个过程在「源实例已完成终态回写」之后执行，
 * 因此失败不会影响源单据，失败行留下 attempts 与 last_error 由定时任务重试。
 */

import type { JsonValue } from "@fsdx/form-engine/schema";
import { and, asc, eq, isNull, or, sql } from "drizzle-orm";
import { db } from "#/db/index";
import {
	type ApprovalChainAction,
	type ApprovalChainTriggerResult,
	type ApprovalInstanceResult,
	approvalChain,
	approvalChainRun,
	approvalInstance,
	formInstance,
} from "#/db/schema";
import { logger } from "#/shared-services/logger";
import { APPROVAL_SUBJECT_TYPES } from "./approval.constants";
import { startApprovalInstance } from "./approval-instance.server";
import {
	ensureApprovalSubjectAdapters,
	getApprovalSubjectAdapter,
} from "./approval-subject.server";

/** 编排规则的读写视图 */
export interface ApprovalChainView {
	id: string;
	name: string;
	description: string | null;
	sourceSubjectType: string;
	sourceSubjectId: string | null;
	triggerResult: ApprovalChainTriggerResult;
	targetSubjectType: string;
	targetSubjectId: string | null;
	bindingKey: string | null;
	action: ApprovalChainAction;
	isEnabled: boolean;
	sortOrder: number;
}

/** 规则列表 */
export async function listApprovalChains(): Promise<ApprovalChainView[]> {
	const rows = await db
		.select()
		.from(approvalChain)
		.where(isNull(approvalChain.deletedAt))
		.orderBy(asc(approvalChain.sortOrder), asc(approvalChain.createdAt));
	return rows.map((row) => ({
		id: row.id,
		name: row.name,
		description: row.description,
		sourceSubjectType: row.sourceSubjectType,
		sourceSubjectId: row.sourceSubjectId,
		triggerResult: row.triggerResult,
		targetSubjectType: row.targetSubjectType,
		targetSubjectId: row.targetSubjectId,
		bindingKey: row.bindingKey,
		action: row.action,
		isEnabled: row.isEnabled,
		sortOrder: row.sortOrder,
	}));
}

/** 新建或更新规则 */
export async function upsertApprovalChain(input: {
	id?: string;
	name: string;
	description?: string | null;
	sourceSubjectType: string;
	sourceSubjectId?: string | null;
	triggerResult: ApprovalChainTriggerResult;
	targetSubjectType: string;
	targetSubjectId?: string | null;
	targetFlowId?: string | null;
	bindingKey?: string | null;
	action: ApprovalChainAction;
	isEnabled?: boolean;
}): Promise<string> {
	await ensureApprovalSubjectAdapters();
	const targetAdapter = getApprovalSubjectAdapter(input.targetSubjectType);
	if (!targetAdapter?.createSubject) {
		throw new Error(
			`目标主体「${input.targetSubjectType}」不支持创建单据，无法作为编排目标`,
		);
	}
	const values = {
		name: input.name,
		description: input.description ?? null,
		sourceSubjectType: input.sourceSubjectType,
		sourceSubjectId: input.sourceSubjectId ?? null,
		triggerResult: input.triggerResult,
		targetSubjectType: input.targetSubjectType,
		targetSubjectId: input.targetSubjectId ?? null,
		targetFlowId: input.targetFlowId ?? null,
		bindingKey: input.bindingKey ?? null,
		action: input.action,
		isEnabled: input.isEnabled ?? true,
		updatedAt: new Date(),
	};
	if (input.id) {
		await db
			.update(approvalChain)
			.set(values)
			.where(eq(approvalChain.id, input.id));
		return input.id;
	}
	const [created] = await db.insert(approvalChain).values(values).returning();
	return created.id;
}

/** 删除规则（软删；已产生的运行记录保留） */
export async function deleteApprovalChain(id: string): Promise<void> {
	await db
		.update(approvalChain)
		.set({ deletedAt: new Date(), updatedAt: new Date() })
		.where(eq(approvalChain.id, id));
}

/** 命中的规则：主体类型一致、单据为空或与源一致、结果为空或与源一致 */
async function matchChains(instance: {
	subjectType: string;
	subjectId: string;
	result: ApprovalInstanceResult | null;
}): Promise<Array<typeof approvalChain.$inferSelect>> {
	if (!instance.result) return [];
	const rows = await db
		.select()
		.from(approvalChain)
		.where(
			and(
				eq(approvalChain.isEnabled, true),
				isNull(approvalChain.deletedAt),
				eq(approvalChain.sourceSubjectType, instance.subjectType),
				or(
					eq(approvalChain.triggerResult, "any"),
					eq(approvalChain.triggerResult, instance.result),
				),
			),
		);
	if (rows.length === 0) return rows;

	// 表单场景下配置的是「表单定义 id」，而实例上是「单据 id」：两种口径都要认。
	// 已经按单据 id 命中的规则不需要再查表单定义，省掉一次查询。
	const needsDefinition = rows.some(
		(chain) =>
			chain.sourceSubjectId &&
			chain.sourceSubjectId !== instance.subjectId &&
			chain.sourceSubjectType === APPROVAL_SUBJECT_TYPES.FORM_INSTANCE,
	);
	const definitionId = needsDefinition
		? await loadFormDefinitionId(instance.subjectId)
		: null;
	return rows.filter(
		(chain) =>
			!chain.sourceSubjectId ||
			chain.sourceSubjectId === instance.subjectId ||
			chain.sourceSubjectId === definitionId,
	);
}

/** 取表单单据对应的表单定义 id（编排按定义匹配源单据） */
async function loadFormDefinitionId(
	instanceSubjectId: string,
): Promise<string | null> {
	const [row] = await db
		.select({ definitionId: formInstance.definitionId })
		.from(formInstance)
		.where(eq(formInstance.id, instanceSubjectId))
		.limit(1);
	return row?.definitionId ?? null;
}

/** 按映射把源单据字段值拍平成目标单据初始值 */
function buildTargetValues(
	action: ApprovalChainAction,
	sourceValues: Record<string, JsonValue>,
): Record<string, JsonValue> {
	const values: Record<string, JsonValue> = { ...(action.fixedValues ?? {}) };
	for (const mapping of action.mappings) {
		const value = sourceValues[mapping.from];
		if (value !== undefined) values[mapping.to] = value;
	}
	return values;
}

/**
 * 按「规则 + 源实例」执行一次目标单据创建
 *
 * 只负责执行与回写运行记录，不做幂等占位——占位由调用方决定（首次走插入、重试走已有行），
 * 并把已建出的目标单据 id 落库，重试复用而不是再建一张。
 */
async function executeChainRun(input: {
	runId: string;
	chain: typeof approvalChain.$inferSelect;
	instance: typeof approvalInstance.$inferSelect;
	/** 上次已建出的目标单据：重试时复用，避免重复建单 */
	createdSubjectId?: string | null;
}): Promise<boolean> {
	const { chain, instance, runId } = input;
	try {
		const adapter = getApprovalSubjectAdapter(chain.targetSubjectType);
		if (!adapter?.createSubject) {
			throw new Error(`目标主体不支持创建单据：${chain.targetSubjectType}`);
		}
		let subjectId = input.createdSubjectId ?? null;
		if (!subjectId) {
			const created = await adapter.createSubject({
				targetKey: chain.targetSubjectId,
				values: buildTargetValues(chain.action, instance.currentSnapshot),
				submitterId: instance.submitterId,
				submitterKind: instance.submitterKind,
			});
			subjectId = created.subjectId;
			// 建单与发起之间崩溃/抛错时，重试必须复用这条单据而不是再建一张
			await db
				.update(approvalChainRun)
				.set({ targetSubjectId: subjectId, updatedAt: new Date() })
				.where(eq(approvalChainRun.id, runId));
		}
		const target = await startApprovalInstance({
			subjectType: chain.targetSubjectType,
			subjectId,
			bindingKey: chain.bindingKey ?? chain.targetSubjectId ?? undefined,
			flowId: chain.targetFlowId ?? undefined,
			submitterId: instance.submitterId,
			submitterKind: instance.submitterKind,
		});
		await db
			.update(approvalChainRun)
			.set({
				status: "succeeded",
				targetInstanceId: target?.id ?? null,
				targetSubjectId: subjectId,
				lastError: null,
				finishedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(eq(approvalChainRun.id, runId));
		logger.info(
			{ chainId: chain.id, sourceInstanceId: instance.id, subjectId },
			"编排已发起目标单据",
		);
		return true;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await db
			.update(approvalChainRun)
			.set({ status: "failed", lastError: message, updatedAt: new Date() })
			.where(eq(approvalChainRun.id, runId));
		logger.error(
			{ err: error, chainId: chain.id, sourceInstanceId: instance.id },
			"编排发起目标单据失败",
		);
		return false;
	}
}

/**
 * 执行命中规则
 *
 * 逐条独立处理：单条失败不影响其它规则；幂等靠运行记录的唯一键保证——
 * 上游重复调用不会重复命中同一条规则，同一条规则的重试则复用已落库的目标单据。
 */
export async function runApprovalChains(instanceId: string): Promise<number> {
	const [instance] = await db
		.select()
		.from(approvalInstance)
		.where(eq(approvalInstance.id, instanceId))
		.limit(1);
	if (!instance?.result) return 0;
	const chains = await matchChains(instance);
	if (chains.length === 0) return 0;

	await ensureApprovalSubjectAdapters();
	let created = 0;
	for (const chain of chains) {
		// 幂等占位：抢到才执行，抢不到说明这条规则已经处理过
		const [run] = await db
			.insert(approvalChainRun)
			.values({
				chainId: chain.id,
				sourceInstanceId: instance.id,
				status: "running",
			})
			.onConflictDoNothing()
			.returning();
		if (!run) continue;
		const ok = await executeChainRun({ runId: run.id, chain, instance });
		if (ok) created += 1;
	}
	return created;
}

/**
 * 补偿：重试失败的编排
 *
 * 直接对已有运行行重放（不经过「插入幂等」入口），成功置 succeeded、失败置 failed；
 * attempts 只增不减，超过上限后不再自动重试，等人工处理。
 */
export async function retryFailedChainRuns(limit = 50): Promise<number> {
	const rows = await db
		.select({
			id: approvalChainRun.id,
			chainId: approvalChainRun.chainId,
			sourceInstanceId: approvalChainRun.sourceInstanceId,
			targetSubjectId: approvalChainRun.targetSubjectId,
			attempts: approvalChainRun.attempts,
		})
		.from(approvalChainRun)
		.where(
			and(
				eq(approvalChainRun.status, "failed"),
				sql`${approvalChainRun.attempts} < 10`,
			),
		)
		.limit(limit);
	if (rows.length === 0) return 0;

	await ensureApprovalSubjectAdapters();
	let retried = 0;
	for (const row of rows) {
		const [chain] = await db
			.select()
			.from(approvalChain)
			.where(eq(approvalChain.id, row.chainId))
			.limit(1);
		if (!chain?.isEnabled || chain.deletedAt) {
			// 规则已删/停用：累加次数并留原因，避免无限重试
			await db
				.update(approvalChainRun)
				.set({
					attempts: row.attempts + 1,
					lastError: "编排规则已删除或停用",
					updatedAt: new Date(),
				})
				.where(eq(approvalChainRun.id, row.id));
			continue;
		}
		const [instance] = await db
			.select()
			.from(approvalInstance)
			.where(eq(approvalInstance.id, row.sourceInstanceId))
			.limit(1);
		if (!instance?.result) {
			await db
				.update(approvalChainRun)
				.set({
					attempts: row.attempts + 1,
					lastError: "源单据尚未产生终态",
					updatedAt: new Date(),
				})
				.where(eq(approvalChainRun.id, row.id));
			continue;
		}
		// 抢占：并发维护下同一行只会被重放一次
		const [claimed] = await db
			.update(approvalChainRun)
			.set({
				status: "running",
				attempts: row.attempts + 1,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(approvalChainRun.id, row.id),
					eq(approvalChainRun.status, "failed"),
				),
			)
			.returning({ id: approvalChainRun.id });
		if (!claimed) continue;
		await executeChainRun({
			runId: row.id,
			chain,
			instance,
			createdSubjectId: row.targetSubjectId,
		});
		retried += 1;
	}
	return retried;
}

export function listChainTargetTypes(): string[] {
	return [
		APPROVAL_SUBJECT_TYPES.FORM_INSTANCE,
		APPROVAL_SUBJECT_TYPES.EXTERNAL,
	];
}
