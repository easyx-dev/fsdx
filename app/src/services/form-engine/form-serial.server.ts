/**
 * 单据取号：按定义 + 周期原子递增，事务内 UPDATE ... RETURNING 保证并发唯一
 *
 * 不使用数据库序列：序列不随表单定义删除回收，也无法按周期重置。
 */

import type { FormSerialRule } from "@fsdx/form-engine/schema";
import dayjs from "dayjs";
import { and, eq, sql } from "drizzle-orm";
import { db } from "#/db/index";
import { formSerial } from "#/db/schema";

/** 默认流水位数 */
const DEFAULT_DIGITS = 4;

/** 按重置周期算周期键：周期变化即重新从 1 开始 */
function periodKeyOf(rule: FormSerialRule, now: dayjs.Dayjs): string {
	switch (rule.reset ?? "none") {
		case "year":
			return now.format("YYYY");
		case "month":
			return now.format("YYYY-MM");
		case "day":
			return now.format("YYYY-MM-DD");
		default:
			return "all";
	}
}

/** 组装编号：前缀 + 日期段 + 补零流水 */
function formatSerialNo(
	rule: FormSerialRule,
	now: dayjs.Dayjs,
	current: number,
): string {
	const prefix = rule.prefix ?? "";
	const datePart = rule.dateFormat ? now.format(rule.dateFormat) : "";
	const digits = rule.digits ?? DEFAULT_DIGITS;
	return `${prefix}${datePart}${String(current).padStart(digits, "0")}`;
}

/**
 * 取下一个单号
 *
 * 并发安全依赖于「先 upsert 占位、再事务内自增并取回」：
 * UPDATE 会对该行加行锁，同一 (definition, periodKey) 的并发请求被串行化。
 */
export async function nextSerialNo(
	definitionId: string,
	rule: FormSerialRule,
	now: dayjs.Dayjs = dayjs(),
): Promise<string> {
	const periodKey = periodKeyOf(rule, now);

	// 占位：并发首次创建时由唯一索引兜住，冲突即忽略
	await db
		.insert(formSerial)
		.values({ definitionId, periodKey, current: 0 })
		.onConflictDoNothing();

	const [updated] = await db
		.update(formSerial)
		.set({ current: sql`${formSerial.current} + 1`, updatedAt: new Date() })
		.where(
			and(
				eq(formSerial.definitionId, definitionId),
				eq(formSerial.periodKey, periodKey),
			),
		)
		.returning({ current: formSerial.current });

	if (!updated) {
		throw new Error("单据取号失败：取号行不存在或已被删除");
	}

	return formatSerialNo(rule, now, updated.current);
}
