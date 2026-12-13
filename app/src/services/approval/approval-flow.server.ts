/**
 * 流程模板：三件套生命周期（元数据 / 草稿 / 不可变版本）与主体绑定
 *
 * 发布才产生新版本；已发布版本不可改，在途实例按实例内的 flowSnapshot 推进。
 */

import {
	type ApprovalFlowConfig,
	hasBlockingFlowIssue,
	parseApprovalFlow,
	validateFlow,
} from "@fsdx/approval/schema";
import {
	and,
	asc,
	desc,
	eq,
	ilike,
	inArray,
	isNull,
	or,
	sql,
} from "drizzle-orm";
import { db } from "#/db/index";
import {
	type ApprovalBindingKind,
	approvalBinding,
	approvalFlow,
	approvalFlowDraft,
	approvalFlowVersion,
	approvalInstance,
} from "#/db/schema";

/** 模板聚合：列表与编辑页共用 */
export interface ApprovalFlowAggregate {
	id: string;
	code: string;
	name: string;
	description: string | null;
	subjectType: string;
	isPublished: boolean;
	version: number;
	draft: {
		version: number;
		baseVersion: number;
		config: ApprovalFlowConfig;
	} | null;
	schema: ApprovalFlowConfig | null;
	updatedAt: Date;
}

/** 列表项：附带绑定数量，便于判断能否删除 */
export interface ApprovalFlowListItem extends ApprovalFlowAggregate {
	bindingCount: number;
	runningCount: number;
}

/** 取聚合的前置查询：发布版优先，其次草稿 */
async function loadFlowRows(flowIds: string[]) {
	if (flowIds.length === 0) return new Map<string, ApprovalFlowAggregate>();
	const rows = await db
		.select({
			flow: approvalFlow,
			versionConfig: approvalFlowVersion.config,
			version: approvalFlowVersion.version,
			draftConfig: approvalFlowDraft.config,
			draftVersion: approvalFlowDraft.version,
			draftBaseVersion: approvalFlowDraft.baseVersion,
		})
		.from(approvalFlow)
		.leftJoin(
			approvalFlowVersion,
			eq(approvalFlowVersion.id, approvalFlow.publishedVersionId),
		)
		.leftJoin(approvalFlowDraft, eq(approvalFlowDraft.flowId, approvalFlow.id))
		.where(
			and(inArray(approvalFlow.id, flowIds), isNull(approvalFlow.deletedAt)),
		);

	const map = new Map<string, ApprovalFlowAggregate>();
	for (const row of rows) {
		const published = row.versionConfig ?? null;
		map.set(row.flow.id, {
			id: row.flow.id,
			code: row.flow.code,
			name: row.flow.name,
			description: row.flow.description,
			subjectType: row.flow.subjectType,
			isPublished: row.flow.isPublished,
			version: row.version ?? 0,
			draft: row.draftConfig
				? {
						version: row.draftVersion ?? 0,
						baseVersion: row.draftBaseVersion ?? 0,
						config: row.draftConfig,
					}
				: null,
			schema: published ?? row.draftConfig ?? null,
			updatedAt: row.flow.updatedAt,
		});
	}
	return map;
}

/** 模板列表 */
export async function listApprovalFlows(
	keyword?: string,
): Promise<ApprovalFlowListItem[]> {
	const where = keyword?.trim()
		? and(
				isNull(approvalFlow.deletedAt),
				or(
					ilike(approvalFlow.name, `%${keyword.trim()}%`),
					ilike(approvalFlow.code, `%${keyword.trim()}%`),
				),
			)
		: isNull(approvalFlow.deletedAt);

	const rows = await db
		.select({ id: approvalFlow.id })
		.from(approvalFlow)
		.where(where)
		.orderBy(asc(approvalFlow.sortOrder), desc(approvalFlow.updatedAt));
	const aggregates = await loadFlowRows(rows.map((row) => row.id));
	if (rows.length === 0) return [];

	const bindingRows = await db
		.select({ flowId: approvalBinding.flowId })
		.from(approvalBinding)
		.where(
			inArray(
				approvalBinding.flowId,
				rows.map((row) => row.id),
			),
		);
	const runningRows = await db
		.select({ flowId: approvalInstance.flowId })
		.from(approvalInstance)
		.where(
			and(
				inArray(
					approvalInstance.flowId,
					rows.map((row) => row.id),
				),
				eq(approvalInstance.status, "running"),
			),
		);
	const bindingCount = new Map<string, number>();
	for (const row of bindingRows) {
		if (!row.flowId) continue;
		bindingCount.set(row.flowId, (bindingCount.get(row.flowId) ?? 0) + 1);
	}
	const runningCount = new Map<string, number>();
	for (const row of runningRows) {
		runningCount.set(row.flowId, (runningCount.get(row.flowId) ?? 0) + 1);
	}

	return rows.flatMap((row) => {
		const aggregate = aggregates.get(row.id);
		if (!aggregate) return [];
		return [
			{
				...aggregate,
				bindingCount: bindingCount.get(row.id) ?? 0,
				runningCount: runningCount.get(row.id) ?? 0,
			},
		];
	});
}

/** 单条模板 */
export async function getApprovalFlow(
	id: string,
): Promise<ApprovalFlowAggregate | null> {
	const map = await loadFlowRows([id]);
	return map.get(id) ?? null;
}

/** 创建模板：落元数据 + 初始草稿（不产生发布版本） */
export async function createApprovalFlow(input: {
	code: string;
	name: string;
	description?: string;
	subjectType?: string;
	config: ApprovalFlowConfig;
	actorId: string | null;
}): Promise<{ id: string }> {
	const parsed = parseApprovalFlow(input.config);
	if (!parsed.ok) {
		throw new Error(
			`流程结构不合法：${parsed.issues.map((item) => item.message).join("；")}`,
		);
	}
	const [created] = await db
		.insert(approvalFlow)
		.values({
			code: input.code,
			name: input.name,
			description: input.description,
			subjectType: input.subjectType ?? "*",
		})
		.returning({ id: approvalFlow.id });

	await db.insert(approvalFlowDraft).values({
		flowId: created.id,
		version: 1,
		baseVersion: 0,
		config: parsed.config,
		updatedBy: input.actorId,
	});
	return { id: created.id };
}

/** 保存草稿：只过结构校验，不影响线上版本 */
export async function saveApprovalFlowDraft(input: {
	id: string;
	config: ApprovalFlowConfig;
	actorId: string | null;
}): Promise<void> {
	const parsed = parseApprovalFlow(input.config);
	if (!parsed.ok) {
		throw new Error(
			`流程结构不合法：${parsed.issues.map((item) => item.message).join("；")}`,
		);
	}
	const aggregate = await getApprovalFlow(input.id);
	if (!aggregate) throw new Error("流程模板不存在或已删除");

	const nextVersion = Math.max(
		aggregate.version + 1,
		aggregate.draft?.version ?? 1,
	);
	const [existing] = await db
		.select({ id: approvalFlowDraft.id })
		.from(approvalFlowDraft)
		.where(eq(approvalFlowDraft.flowId, input.id))
		.limit(1);

	if (existing) {
		await db
			.update(approvalFlowDraft)
			.set({
				config: parsed.config,
				version: nextVersion,
				baseVersion: aggregate.version,
				updatedBy: input.actorId,
				updatedAt: new Date(),
			})
			.where(eq(approvalFlowDraft.id, existing.id));
	} else {
		await db.insert(approvalFlowDraft).values({
			flowId: input.id,
			version: nextVersion,
			baseVersion: aggregate.version,
			config: parsed.config,
			updatedBy: input.actorId,
		});
	}
	await db
		.update(approvalFlow)
		.set({ updatedAt: new Date() })
		.where(eq(approvalFlow.id, input.id));
}

/**
 * 发布：图与表达式校验通过后固化为不可变版本
 *
 * 字段引用（可写字段、条件字段）不在发布时校验——同一条流程可绑定多个主体，
 * 字段清单随主体而变；绑定页与启动时会按具体主体再校验。
 */
export async function publishApprovalFlow(input: {
	id: string;
	actorId: string | null;
}): Promise<{ version: number }> {
	const aggregate = await getApprovalFlow(input.id);
	if (!aggregate) throw new Error("流程模板不存在或已删除");
	const config = aggregate.draft?.config ?? aggregate.schema;
	if (!config) throw new Error("没有可发布的流程内容");

	const issues = validateFlow(config);
	if (hasBlockingFlowIssue(issues)) {
		throw new Error(
			`流程校验未通过：\n${issues
				.filter((item) => item.severity === "error")
				.map((item) => item.message)
				.join("\n")}`,
		);
	}

	const nextVersion = aggregate.version + 1;
	const [version] = await db
		.insert(approvalFlowVersion)
		.values({
			flowId: input.id,
			version: nextVersion,
			config,
			createdBy: input.actorId,
		})
		.returning({ id: approvalFlowVersion.id });

	await db
		.update(approvalFlow)
		.set({
			publishedVersionId: version.id,
			isPublished: true,
			updatedAt: new Date(),
		})
		.where(eq(approvalFlow.id, input.id));

	await db
		.delete(approvalFlowDraft)
		.where(eq(approvalFlowDraft.flowId, input.id));
	return { version: nextVersion };
}

/** 下架：不影响在途实例 */
export async function unpublishApprovalFlow(id: string): Promise<void> {
	await db
		.update(approvalFlow)
		.set({ isPublished: false, updatedAt: new Date() })
		.where(eq(approvalFlow.id, id));
}

/** 版本列表 */
export async function listApprovalFlowVersions(flowId: string) {
	return db
		.select({
			id: approvalFlowVersion.id,
			version: approvalFlowVersion.version,
			createdAt: approvalFlowVersion.createdAt,
			createdBy: approvalFlowVersion.createdBy,
		})
		.from(approvalFlowVersion)
		.where(eq(approvalFlowVersion.flowId, flowId))
		.orderBy(desc(approvalFlowVersion.version));
}

/** 版本切换：把指定版本载入草稿（不影响线上） */
export async function switchApprovalFlowVersion(input: {
	id: string;
	version: number;
	actorId: string | null;
}): Promise<void> {
	const [target] = await db
		.select({ config: approvalFlowVersion.config })
		.from(approvalFlowVersion)
		.where(
			and(
				eq(approvalFlowVersion.flowId, input.id),
				eq(approvalFlowVersion.version, input.version),
			),
		)
		.limit(1);
	if (!target) throw new Error("目标版本不存在");

	const aggregate = await getApprovalFlow(input.id);
	if (!aggregate) throw new Error("流程模板不存在或已删除");
	const [existing] = await db
		.select({ id: approvalFlowDraft.id })
		.from(approvalFlowDraft)
		.where(eq(approvalFlowDraft.flowId, input.id))
		.limit(1);
	if (existing) {
		await db
			.update(approvalFlowDraft)
			.set({
				config: target.config,
				version: aggregate.version + 1,
				baseVersion: input.version,
				updatedBy: input.actorId,
				updatedAt: new Date(),
			})
			.where(eq(approvalFlowDraft.id, existing.id));
	} else {
		await db.insert(approvalFlowDraft).values({
			flowId: input.id,
			version: aggregate.version + 1,
			baseVersion: input.version,
			config: target.config,
			updatedBy: input.actorId,
		});
	}
}

/** 删除模板：存在绑定或在途实例时拒绝 */
export async function deleteApprovalFlow(id: string): Promise<void> {
	const [binding] = await db
		.select({ id: approvalBinding.id })
		.from(approvalBinding)
		.where(eq(approvalBinding.flowId, id))
		.limit(1);
	if (binding) throw new Error("该流程仍被主体绑定，请先解除绑定");
	const [running] = await db
		.select({ id: approvalInstance.id })
		.from(approvalInstance)
		.where(
			and(
				eq(approvalInstance.flowId, id),
				eq(approvalInstance.status, "running"),
			),
		)
		.limit(1);
	if (running) throw new Error("该流程仍有在途实例，请先终止后再删除");

	await db
		.update(approvalFlow)
		.set({ deletedAt: new Date() })
		.where(eq(approvalFlow.id, id));
}

/** 绑定列表（含模板名与发布状态） */
/** 绑定列表行：关闭审批的行没有流程，故流程相关字段可空 */
export interface ApprovalBindingView {
	id: string;
	subjectType: string;
	subjectId: string | null;
	kind: ApprovalBindingKind;
	flowId: string | null;
	flowName: string | null;
	flowCode: string | null;
	isPublished: boolean | null;
	isEnabled: boolean;
	updatedAt: Date;
}

export async function listApprovalBindings(
	subjectType?: string,
): Promise<ApprovalBindingView[]> {
	// 关闭审批（kind=none / flowId 为空）的行没有可 join 的流程，必须走 left join，
	// 否则它们不会出现在列表里，管理端既看不到也解不开
	const where = and(
		subjectType ? eq(approvalBinding.subjectType, subjectType) : undefined,
		or(isNull(approvalBinding.flowId), isNull(approvalFlow.deletedAt)),
	);
	return db
		.select({
			id: approvalBinding.id,
			subjectType: approvalBinding.subjectType,
			subjectId: approvalBinding.subjectId,
			kind: approvalBinding.kind,
			isEnabled: approvalBinding.isEnabled,
			flowId: approvalBinding.flowId,
			flowName: approvalFlow.name,
			flowCode: approvalFlow.code,
			isPublished: approvalFlow.isPublished,
			updatedAt: approvalBinding.updatedAt,
		})
		.from(approvalBinding)
		.leftJoin(approvalFlow, eq(approvalFlow.id, approvalBinding.flowId))
		.where(where)
		.orderBy(asc(approvalBinding.subjectType), asc(approvalBinding.updatedAt));
}

/** 绑定 / 解绑：同一目标只能有一条（精确目标与类型默认各一条） */
export async function upsertApprovalBinding(input: {
	subjectType: string;
	subjectId?: string | null;
	flowId?: string | null;
	/** 缺省按是否有流程推导：有流程走流程，无流程即关闭审批 */
	kind?: ApprovalBindingKind;
	isEnabled?: boolean;
}): Promise<{ id: string }> {
	const subjectId = input.subjectId ?? null;
	const kind: ApprovalBindingKind =
		input.kind ?? (input.flowId ? "flow" : "none");
	// kind=none 时清掉流程引用，避免「已关闭审批」的行仍挂着流程误导阅读
	const flowId = kind === "none" ? null : (input.flowId ?? null);
	const [existing] = await db
		.select({ id: approvalBinding.id })
		.from(approvalBinding)
		.where(
			and(
				eq(approvalBinding.subjectType, input.subjectType),
				subjectId === null
					? isNull(approvalBinding.subjectId)
					: eq(approvalBinding.subjectId, subjectId),
			),
		)
		.limit(1);

	if (existing) {
		await db
			.update(approvalBinding)
			.set({
				flowId,
				kind,
				isEnabled: input.isEnabled ?? true,
				updatedAt: new Date(),
			})
			.where(eq(approvalBinding.id, existing.id));
		return { id: existing.id };
	}
	const [created] = await db
		.insert(approvalBinding)
		.values({
			subjectType: input.subjectType,
			subjectId,
			flowId,
			kind,
			isEnabled: input.isEnabled ?? true,
		})
		.returning({ id: approvalBinding.id });
	return { id: created.id };
}

/** 解除绑定 */
export async function deleteApprovalBinding(id: string): Promise<void> {
	await db.delete(approvalBinding).where(eq(approvalBinding.id, id));
}

/** 绑定解析结果：走流程 / 明确关闭审批（关闭后不再回落该类型的默认流程） */
export type ResolvedApprovalBinding =
	| { kind: "flow"; flowId: string }
	| { kind: "none" };

/** 绑定是否启用（表单/新闻提交时判断是否需要发起审批） */
export async function resolveBinding(input: {
	subjectType: string;
	subjectId: string;
}): Promise<ResolvedApprovalBinding | null> {
	const [exact] = await db
		.select({ flowId: approvalBinding.flowId, kind: approvalBinding.kind })
		.from(approvalBinding)
		.where(
			and(
				eq(approvalBinding.subjectType, input.subjectType),
				eq(approvalBinding.subjectId, input.subjectId),
				eq(approvalBinding.isEnabled, true),
			),
		)
		.limit(1);
	// 精确绑定解析不出流程（如历史行 kind=flow 但 flowId 为空）时继续走默认绑定，
	// 不能就此当成「无绑定」——那会静默关掉该主体的审批
	const exactResolved = exact ? toResolvedBinding(exact) : null;
	if (exactResolved) return exactResolved;

	const [fallback] = await db
		.select({ flowId: approvalBinding.flowId, kind: approvalBinding.kind })
		.from(approvalBinding)
		.where(
			and(
				eq(approvalBinding.subjectType, input.subjectType),
				isNull(approvalBinding.subjectId),
				eq(approvalBinding.isEnabled, true),
			),
		)
		.limit(1);
	return fallback ? toResolvedBinding(fallback) : null;
}

/** 绑定行 → 解析结果：none 优先，其次要求已配置流程 */
function toResolvedBinding(row: {
	flowId: string | null;
	kind: ApprovalBindingKind;
}): ResolvedApprovalBinding | null {
	if (row.kind === "none") return { kind: "none" };
	return row.flowId ? { kind: "flow", flowId: row.flowId } : null;
}

/** 生效绑定摘要：填写页提示并预览审批流 */
export type EffectiveApprovalBinding =
	| {
			kind: "flow";
			flowId: string;
			flowName: string;
			isPublished: boolean;
			/** 已发布版本号与流程配置；未发布时为 null（不展示草稿） */
			version: number | null;
			config: ApprovalFlowConfig | null;
	  }
	| { kind: "none" };

export async function getEffectiveApprovalBinding(input: {
	subjectType: string;
	subjectId: string;
}): Promise<EffectiveApprovalBinding | null> {
	const binding = await resolveBinding(input);
	if (!binding) return null;
	if (binding.kind === "none") return { kind: "none" };
	const flow = await getApprovalFlow(binding.flowId);
	if (!flow) return null;
	const published = flow.isPublished
		? await getPublishedFlow(binding.flowId)
		: null;
	return {
		kind: "flow",
		flowId: flow.id,
		flowName: flow.name,
		isPublished: flow.isPublished,
		version: published?.version ?? null,
		config: published?.config ?? null,
	};
}

/** 取已发布的流程内容（启动实例时用） */
export async function getPublishedFlow(flowId: string): Promise<{
	flowId: string;
	version: number;
	config: ApprovalFlowConfig;
} | null> {
	const [row] = await db
		.select({
			id: approvalFlow.id,
			isPublished: approvalFlow.isPublished,
			publishedVersionId: approvalFlow.publishedVersionId,
			version: approvalFlowVersion.version,
			config: approvalFlowVersion.config,
		})
		.from(approvalFlow)
		.leftJoin(
			approvalFlowVersion,
			eq(approvalFlowVersion.id, approvalFlow.publishedVersionId),
		)
		.where(and(eq(approvalFlow.id, flowId), isNull(approvalFlow.deletedAt)))
		.limit(1);
	if (!row?.isPublished || !row.config || row.version === null) return null;
	return { flowId: row.id, version: row.version, config: row.config };
}

/** 模板被多少个主体绑定（编排页展示） */
export async function countFlowBindings(flowId: string): Promise<number> {
	const [row] = await db
		.select({ total: sql<number>`count(*)::int` })
		.from(approvalBinding)
		.where(eq(approvalBinding.flowId, flowId));
	return row?.total ?? 0;
}
