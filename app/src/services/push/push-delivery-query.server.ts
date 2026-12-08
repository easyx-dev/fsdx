/**
 * 投递记录查询：分页列表 / 24h 统计 / 渠道成功率
 *
 * 与投递执行（push.server）分离——本模块只读，不含状态变更与外部调用。
 */
import { and, eq, gte, inArray, or, sql } from "drizzle-orm";
import { db } from "#/db/index";
import { pushDelivery } from "#/db/schema";
import {
	buildSortClause,
	executePaginatedQuery,
	paginationOffset,
} from "#/shared-services/query/query-utils.server";
import type { PushListParams } from "./push-config.server";

/** 投递记录列表项 */
export type PushDeliveryRecord = typeof pushDelivery.$inferSelect;

/** 投递记录列表（分页 + 场景 / 状态 / 关键词筛选） */
export async function getDeliveryList(params: PushListParams): Promise<{
	records: PushDeliveryRecord[];
	total: number;
	page: number;
	pageSize: number;
}> {
	const keyword = params.keyword?.trim();
	const where = and(
		params.scene ? eq(pushDelivery.scene, params.scene) : undefined,
		params.type
			? eq(pushDelivery.status, params.type as PushDeliveryRecord["status"])
			: undefined,
		keyword
			? or(
					sql`${pushDelivery.recipient} ILIKE ${`%${keyword}%`}`,
					sql`${pushDelivery.lastError} ILIKE ${`%${keyword}%`}`,
				)
			: undefined,
	);

	return executePaginatedQuery(
		db
			.select()
			.from(pushDelivery)
			.where(where)
			.orderBy(
				buildSortClause(
					{ createdAt: pushDelivery.createdAt },
					params.sortField,
					params.sortOrder,
					"createdAt",
				),
			)
			.limit(params.pageSize)
			.offset(paginationOffset(params.page, params.pageSize)),
		db.$count(db.select().from(pushDelivery).where(where)),
		params.page,
		params.pageSize,
	);
}

/** 24 小时统计：成功率、失败数、平均耗时、当前积压 */
export interface DeliveryStats {
	/** 24h 内成功条数 */
	success: number;
	/** 24h 内失败（failed + dead）条数 */
	failed: number;
	/** 24h 内成功投递的平均耗时（毫秒） */
	avgDurationMs: number;
	/** 当前待投递（pending + failed）条数 */
	backlog: number;
}

/** 取投递统计（投递页顶部展示） */
export async function getDeliveryStats(): Promise<DeliveryStats> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const [success, failed, avg, backlog] = await Promise.all([
		db.$count(
			db
				.select()
				.from(pushDelivery)
				.where(
					and(
						eq(pushDelivery.status, "success"),
						gte(pushDelivery.createdAt, since),
					),
				),
		),
		db.$count(
			db
				.select()
				.from(pushDelivery)
				.where(
					and(
						inArray(pushDelivery.status, ["failed", "dead"]),
						gte(pushDelivery.createdAt, since),
					),
				),
		),
		db
			.select({
				avg: sql<number>`COALESCE(AVG(${pushDelivery.durationMs}), 0)::int`,
			})
			.from(pushDelivery)
			.where(
				and(
					eq(pushDelivery.status, "success"),
					gte(pushDelivery.createdAt, since),
				),
			),
		db.$count(
			db
				.select()
				.from(pushDelivery)
				.where(inArray(pushDelivery.status, ["pending", "failed"])),
		),
	]);

	return {
		success,
		failed,
		avgDurationMs: avg[0]?.avg ?? 0,
		backlog,
	};
}

/** 渠道 24h 成功率（渠道列表展示） */
export async function getChannelSuccessRates(): Promise<
	Map<string, number | null>
> {
	const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
	const rows = await db
		.select({
			channelId: pushDelivery.channelId,
			status: pushDelivery.status,
		})
		.from(pushDelivery)
		.where(
			and(
				gte(pushDelivery.createdAt, since),
				inArray(pushDelivery.status, ["success", "failed", "dead"]),
			),
		);

	const tally = new Map<string, { ok: number; total: number }>();
	for (const row of rows) {
		if (!row.channelId) continue;
		const entry = tally.get(row.channelId) ?? { ok: 0, total: 0 };
		entry.total += 1;
		if (row.status === "success") entry.ok += 1;
		tally.set(row.channelId, entry);
	}

	const rates = new Map<string, number | null>();
	for (const [channelId, entry] of tally) {
		rates.set(channelId, entry.total === 0 ? null : entry.ok / entry.total);
	}
	return rates;
}
