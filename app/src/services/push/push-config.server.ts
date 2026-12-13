/**
 * 推送配置服务：渠道 / 策略 / 模板的 CRUD 与预置数据播种
 *
 * 保护规则集中在此：预置项（`is_system`）不可删；被策略引用的渠道不可删；
 * code 唯一性在未删除行内成立（软删除后允许同名重建）。
 */
import { and, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { db } from "#/db/index";
import { pushChannel, pushPolicy, pushTemplate } from "#/db/schema";
import { logger } from "#/shared-services/logger";
import {
	buildSortClause,
	executePaginatedQuery,
	notDeleted,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import {
	PRESET_CHANNELS,
	PRESET_POLICIES,
	PRESET_TEMPLATES,
	type PushPolicyPreset,
} from "./push.constants";
import type {
	pushChannelCreateSchema,
	pushChannelUpdateSchema,
	pushListSchema,
	pushPolicyCreateSchema,
	pushPolicyUpdateSchema,
	pushTemplateCreateSchema,
	pushTemplateUpdateSchema,
} from "./push.schemas";

/** 渠道行 */
export type PushChannelRecord = typeof pushChannel.$inferSelect;
/** 策略行 */
export type PushPolicyRecord = typeof pushPolicy.$inferSelect;
/** 模板行 */
export type PushTemplateRecord = typeof pushTemplate.$inferSelect;

/** 新建渠道入参 */
export type CreateChannelInput = z.infer<typeof pushChannelCreateSchema>;
/** 更新渠道入参 */
export type UpdateChannelInput = z.infer<typeof pushChannelUpdateSchema>;
/** 新建策略入参 */
export type CreatePolicyInput = z.infer<typeof pushPolicyCreateSchema>;
/** 更新策略入参 */
export type UpdatePolicyInput = z.infer<typeof pushPolicyUpdateSchema>;
/** 新建模板入参 */
export type CreateTemplateInput = z.infer<typeof pushTemplateCreateSchema>;
/** 更新模板入参 */
export type UpdateTemplateInput = z.infer<typeof pushTemplateUpdateSchema>;
/** 列表查询参数 */
export type PushListParams = z.infer<typeof pushListSchema>;

/** 渠道列表项：附带被策略引用次数（删除前的提示依据） */
export interface PushChannelListItem extends PushChannelRecord {
	referencedBy: number;
}

/** 策略列表项：附带渠道可用性统计（全部停用即等同该场景停用） */
export interface PushPolicyListItem extends PushPolicyRecord {
	totalChannels: number;
	enabledChannels: number;
}

/** 策略里的渠道引用（展开 stages 后的扁平结果） */
function flattenChannelIds(policy: Pick<PushPolicyRecord, "stages">): string[] {
	return policy.stages.flatMap((stage) => stage.channelIds);
}

/** 未删除条件的短别名 */
function alive() {
	return isNull(pushChannel.deletedAt);
}

/** 判断 code 是否已被未删除行占用 */
async function isCodeTaken(
	table: typeof pushChannel | typeof pushPolicy | typeof pushTemplate,
	code: string,
	exceptId?: string,
): Promise<boolean> {
	const where = exceptId
		? and(
				eq(table.code, code),
				isNull(table.deletedAt),
				sql`${table.id} <> ${exceptId}`,
			)
		: and(eq(table.code, code), isNull(table.deletedAt));
	const [row] = await db
		.select({ id: table.id })
		.from(table)
		.where(where)
		.limit(1);
	return Boolean(row);
}

/**
 * 取渠道 by code（含已停用，不含已删除）
 * 投递链里用 code 引用预置渠道，故按 code 查询是主路径
 */
export async function getChannelByCode(
	code: string,
): Promise<PushChannelRecord | undefined> {
	const [row] = await db
		.select()
		.from(pushChannel)
		.where(and(eq(pushChannel.code, code), alive()))
		.limit(1);
	return row;
}

/** 取渠道 by id */
export async function getChannelById(
	id: string,
): Promise<PushChannelRecord | undefined> {
	const [row] = await db
		.select()
		.from(pushChannel)
		.where(and(eq(pushChannel.id, id), alive()))
		.limit(1);
	return row;
}

/** 取全部可用渠道（未删除，含停用：调用方自行按 enabled 过滤） */
export async function listAllChannels(): Promise<PushChannelRecord[]> {
	return db
		.select()
		.from(pushChannel)
		.where(alive())
		.orderBy(asc(pushChannel.code));
}

/** 渠道列表（分页 + 关键词 + 类型筛选），附带被引用次数 */
export async function getChannelList(params: PushListParams): Promise<{
	records: PushChannelListItem[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const where = and(
		alive(),
		keyword
			? or(
					sql`${pushChannel.code} ILIKE ${`%${keyword}%`}`,
					sql`${pushChannel.name} ILIKE ${`%${keyword}%`}`,
				)
			: undefined,
		params.type
			? eq(pushChannel.type, params.type as PushChannelRecord["type"])
			: undefined,
	);

	const [records, total, policies] = await Promise.all([
		db
			.select()
			.from(pushChannel)
			.where(where)
			.orderBy(
				buildSortClause(
					{ code: pushChannel.code, createdAt: pushChannel.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(params.pageSize)
			.offset(paginationOffset(params.page, params.pageSize)),
		db.$count(db.select().from(pushChannel).where(where)),
		db
			.select({ stages: pushPolicy.stages })
			.from(pushPolicy)
			.where(notDeleted(pushPolicy.deletedAt)),
	]);

	const usage = new Map<string, number>();
	for (const policy of policies) {
		for (const channelId of flattenChannelIds({ stages: policy.stages })) {
			usage.set(channelId, (usage.get(channelId) ?? 0) + 1);
		}
	}

	return executePaginatedQuery(
		Promise.resolve(
			records.map((row) => ({ ...row, referencedBy: usage.get(row.id) ?? 0 })),
		),
		Promise.resolve(total),
		params.page,
		params.pageSize,
	);
}

/** 新建渠道 */
export async function createChannel(
	input: CreateChannelInput,
): Promise<PushChannelRecord | undefined> {
	if (await isCodeTaken(pushChannel, input.code)) {
		throw new Error(`渠道标识 ${input.code} 已存在`);
	}
	const [row] = await db.insert(pushChannel).values(input).returning();
	return row;
}

/**
 * 更新渠道（code 不可改）
 *
 * 同类型渠道的 `config` 与库中旧值合并：管理端表单只覆盖它渲染过的字段，
 * 整体替换会把 `replyTo` / 自定义请求头 / 超时这类未上表单的配置静默清空。
 * 换了类型则不合并——旧类型的字段对新类型没有意义。
 */
export async function updateChannel(
	id: string,
	input: Omit<UpdateChannelInput, "id">,
): Promise<PushChannelRecord | undefined> {
	const existing = await getChannelById(id);
	if (!existing) throw new Error("渠道不存在");

	const nextType = input.type ?? existing.type;
	const config =
		input.config && nextType === existing.type
			? ({ ...existing.config, ...input.config } as PushChannelRecord["config"])
			: input.config;

	const [row] = await db
		.update(pushChannel)
		.set({ ...input, config, updatedAt: new Date() })
		.where(and(eq(pushChannel.id, id), alive()))
		.returning();
	return row;
}

/** 删除渠道（软删除）：预置项与仍被策略引用的渠道不可删 */
export async function deleteChannel(id: string): Promise<void> {
	const record = await getChannelById(id);
	if (!record) throw new Error("渠道不存在");
	if (record.isSystem) throw new Error("预置渠道不可删除");

	const policies = await db
		.select({ code: pushPolicy.code, stages: pushPolicy.stages })
		.from(pushPolicy)
		.where(notDeleted(pushPolicy.deletedAt));
	const referencing = policies.filter((p) =>
		flattenChannelIds({ stages: p.stages }).includes(id),
	);
	if (referencing.length > 0) {
		throw new Error(
			`该渠道正被 ${referencing.length} 条策略使用（${referencing
				.map((p) => p.code)
				.join("、")}），请先调整策略`,
		);
	}

	await db
		.update(pushChannel)
		.set({ deletedAt: new Date() })
		.where(eq(pushChannel.id, id));
}

/** 取策略 by code（含停用；调用方自行判断 enabled） */
export async function getPolicyByCode(
	code: string,
): Promise<PushPolicyRecord | undefined> {
	const [row] = await db
		.select()
		.from(pushPolicy)
		.where(and(eq(pushPolicy.code, code), notDeleted(pushPolicy.deletedAt)))
		.limit(1);
	return row;
}

/** 取策略 by id */
export async function getPolicyById(
	id: string,
): Promise<PushPolicyRecord | undefined> {
	const [row] = await db
		.select()
		.from(pushPolicy)
		.where(and(eq(pushPolicy.id, id), notDeleted(pushPolicy.deletedAt)))
		.limit(1);
	return row;
}

/** 策略列表（分页 + 关键词），附带渠道可用性统计 */
export async function getPolicyList(params: PushListParams): Promise<{
	records: PushPolicyListItem[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const where = and(
		notDeleted(pushPolicy.deletedAt),
		keyword
			? or(
					sql`${pushPolicy.code} ILIKE ${`%${keyword}%`}`,
					sql`${pushPolicy.name} ILIKE ${`%${keyword}%`}`,
				)
			: undefined,
	);

	const [records, total, channels] = await Promise.all([
		db
			.select()
			.from(pushPolicy)
			.where(where)
			.orderBy(
				buildSortClause(
					{ code: pushPolicy.code, createdAt: pushPolicy.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(params.pageSize)
			.offset(paginationOffset(params.page, params.pageSize)),
		db.$count(db.select().from(pushPolicy).where(where)),
		db
			.select({ id: pushChannel.id, enabled: pushChannel.enabled })
			.from(pushChannel)
			.where(alive()),
	]);

	const enabledMap = new Map(channels.map((c) => [c.id, c.enabled]));
	const withStats = records.map((row) => {
		const ids = flattenChannelIds(row);
		return {
			...row,
			totalChannels: ids.length,
			enabledChannels: ids.filter((id) => enabledMap.get(id)).length,
		};
	});

	return executePaginatedQuery(
		Promise.resolve(withStats),
		Promise.resolve(total),
		params.page,
		params.pageSize,
	);
}

/** 新建策略 */
export async function createPolicy(
	input: CreatePolicyInput,
): Promise<PushPolicyRecord | undefined> {
	if (await isCodeTaken(pushPolicy, input.code)) {
		throw new Error(`场景标识 ${input.code} 已存在`);
	}
	const [row] = await db.insert(pushPolicy).values(input).returning();
	return row;
}

/** 更新策略（运维策略的失败告警强制关闭，防止递归） */
export async function updatePolicy(
	id: string,
	input: Omit<UpdatePolicyInput, "id">,
): Promise<PushPolicyRecord | undefined> {
	const existing = await getPolicyById(id);
	if (!existing) throw new Error("策略不存在");

	const next = { ...input, updatedAt: new Date() };
	if (existing.isSystem && existing.code === "ops-default") {
		next.alertOnFailure = false;
	}

	const [row] = await db
		.update(pushPolicy)
		.set(next)
		.where(and(eq(pushPolicy.id, id), notDeleted(pushPolicy.deletedAt)))
		.returning();
	return row;
}

/** 删除策略（软删除）：预置项不可删 */
export async function deletePolicy(id: string): Promise<void> {
	const record = await getPolicyById(id);
	if (!record) throw new Error("策略不存在");
	if (record.isSystem) throw new Error("预置策略不可删除");

	await db
		.update(pushPolicy)
		.set({ deletedAt: new Date() })
		.where(eq(pushPolicy.id, id));
}

/** 取模板 by code */
export async function getTemplateByCode(
	code: string,
): Promise<PushTemplateRecord | undefined> {
	const [row] = await db
		.select()
		.from(pushTemplate)
		.where(and(eq(pushTemplate.code, code), notDeleted(pushTemplate.deletedAt)))
		.limit(1);
	return row;
}

/** 模板列表（分页 + 关键词 + 类型） */
export async function getTemplateList(params: PushListParams): Promise<{
	records: PushTemplateRecord[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const where = and(
		notDeleted(pushTemplate.deletedAt),
		keyword
			? or(
					sql`${pushTemplate.code} ILIKE ${`%${keyword}%`}`,
					sql`${pushTemplate.name} ILIKE ${`%${keyword}%`}`,
				)
			: undefined,
		params.type
			? eq(pushTemplate.channelType, params.type as PushChannelRecord["type"])
			: undefined,
	);

	return executePaginatedQuery(
		db
			.select()
			.from(pushTemplate)
			.where(where)
			.orderBy(
				buildSortClause(
					{ code: pushTemplate.code, createdAt: pushTemplate.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(params.pageSize)
			.offset(paginationOffset(params.page, params.pageSize)),
		db.$count(db.select().from(pushTemplate).where(where)),
		params.page,
		params.pageSize,
	);
}

/** 新建模板 */
export async function createTemplate(
	input: CreateTemplateInput,
): Promise<PushTemplateRecord | undefined> {
	if (await isCodeTaken(pushTemplate, input.code)) {
		throw new Error(`模板标识 ${input.code} 已存在`);
	}
	const [row] = await db.insert(pushTemplate).values(input).returning();
	return row;
}

/** 更新模板 */
export async function updateTemplate(
	id: string,
	input: Omit<UpdateTemplateInput, "id">,
): Promise<PushTemplateRecord | undefined> {
	const [row] = await db
		.update(pushTemplate)
		.set({ ...input, updatedAt: new Date() })
		.where(and(eq(pushTemplate.id, id), notDeleted(pushTemplate.deletedAt)))
		.returning();
	return row;
}

/** 删除模板（软删除）：预置项不可删 */
export async function deleteTemplate(id: string): Promise<void> {
	const [record] = await db
		.select()
		.from(pushTemplate)
		.where(and(eq(pushTemplate.id, id), notDeleted(pushTemplate.deletedAt)))
		.limit(1);
	if (!record) throw new Error("模板不存在");
	if (record.isSystem) throw new Error("预置模板不可删除");

	await db
		.update(pushTemplate)
		.set({ deletedAt: new Date() })
		.where(eq(pushTemplate.id, id));
}

/**
 * 按预置定义幂等创建策略
 *
 * 宿主模块自带推送场景时经此登记，避免通用推送模块硬编码业务场景；
 * 已存在则不覆盖，保留运维在渠道管理里的调整。
 */
export async function ensurePushPolicyPresets(
	presets: readonly PushPolicyPreset[],
): Promise<void> {
	for (const preset of presets) {
		if (await getPolicyByCode(preset.code)) continue;
		const stages: { channelIds: string[]; label?: string }[] = [];
		for (const stage of preset.stages) {
			const channels = await db
				.select({ id: pushChannel.id, code: pushChannel.code })
				.from(pushChannel)
				.where(and(inArray(pushChannel.code, stage.channelCodes), alive()));
			stages.push({
				channelIds: channels.map((c) => c.id),
				label: stage.label,
			});
		}
		await db.insert(pushPolicy).values({
			code: preset.code,
			name: preset.name,
			stages,
			alertOnFailure: preset.alertOnFailure,
			silenceWindowSeconds: preset.silenceWindowSeconds,
			isSystem: true,
			description: preset.description,
		});
		logger.info({ code: preset.code }, "已创建预置推送策略");
	}
}

/**
 * 播种预置数据（启动时幂等执行）
 *
 * 已存在则**不覆盖**（保留运维改动）；策略的阶梯在播种时才把渠道 code 解析成 id，
 * 因此预置数据不必也不应写死 uuid。
 */
export async function ensurePushPresets(): Promise<void> {
	// 渠道
	for (const preset of PRESET_CHANNELS) {
		if (await getChannelByCode(preset.code)) continue;
		await db.insert(pushChannel).values({
			code: preset.code,
			name: preset.name,
			type: preset.type,
			isSystem: true,
			// 预置渠道默认停用：凭据为空时启用只会在投递时反复失败
			enabled: false,
			description: preset.description,
			config:
				preset.type === "email"
					? {
							type: "email",
							host: "",
							port: 587,
							secure: false,
							user: "",
							from: "",
						}
					: { type: "sms", signName: "", templates: [] },
		});
		logger.info({ code: preset.code }, "已创建预置推送渠道");
	}

	// 策略
	await ensurePushPolicyPresets(PRESET_POLICIES);

	// 模板
	for (const preset of PRESET_TEMPLATES) {
		if (await getTemplateByCode(preset.code)) continue;
		await db.insert(pushTemplate).values({
			code: preset.code,
			name: preset.name,
			channelType: preset.channelType,
			format: preset.format,
			title: preset.title,
			content: preset.content,
			variables: preset.variables,
			isSystem: true,
			description: preset.description,
		});
		logger.info({ code: preset.code }, "已创建预置推送模板");
	}
}

/**
 * 启动健康检查：关键场景无可用渠道时明确告警
 *
 * 「没有可用渠道」不会报错，只会在用户点「获取验证码」时静默失败——必须让它在启动日志里显形。
 */
export async function checkPushHealth(): Promise<void> {
	const policy = await getPolicyByCode("email-verify-code");
	if (!policy?.enabled) {
		logger.warn(
			"推送健康检查：邮箱验证码场景未启用，注册与找回密码将无法发送验证码",
		);
		return;
	}
	const ids = flattenChannelIds(policy);
	if (ids.length === 0) {
		logger.warn(
			"推送健康检查：邮箱验证码场景未配置渠道，注册与找回密码将无法发送验证码",
		);
		return;
	}
	const [available] = await db
		.select({ count: count() })
		.from(pushChannel)
		.where(
			and(inArray(pushChannel.id, ids), alive(), eq(pushChannel.enabled, true)),
		);
	if ((available?.count ?? 0) === 0) {
		logger.warn(
			"推送健康检查：邮箱验证码场景的所有渠道均已停用，注册与找回密码将无法发送验证码",
		);
	}
}
