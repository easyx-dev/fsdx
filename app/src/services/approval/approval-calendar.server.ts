/**
 * 审批时限与工作日历
 *
 * 时限分两种口径：自然小时直接加时长；工作日小时按工作日历推进（跳过周末与节假日）。
 * 日历本身存系统配置（`approval.work_calendar` 的 JSON），未配置时用缺省日历，
 * 因此部署即可用、需要时再按企业假期调整。
 */

import type { CalendarMode } from "@fsdx/approval/schema";
import {
	addWorkHours,
	DEFAULT_WORK_CALENDAR,
	type WorkCalendar,
} from "@fsdx/lib/workday";
import {
	getConfig,
	upsertConfig,
} from "#/shared-services/config/config.server";
import { logger } from "#/shared-services/logger";

/** 工作日历的配置键 */
export const WORK_CALENDAR_CONFIG_KEY = "approval.work_calendar";

/** 最佳努力解析配置里的日历，格式不合法时回退缺省日历 */
function parseCalendar(raw: string | null): WorkCalendar {
	if (!raw) return DEFAULT_WORK_CALENDAR;
	try {
		const parsed = JSON.parse(raw) as Partial<WorkCalendar>;
		const weekend = Array.isArray(parsed.weekend)
			? parsed.weekend.filter(
					(item): item is number =>
						typeof item === "number" && item >= 0 && item <= 6,
				)
			: DEFAULT_WORK_CALENDAR.weekend;
		const holidays = Array.isArray(parsed.holidays)
			? parsed.holidays.filter(
					(item): item is string => typeof item === "string",
				)
			: [];
		const startHour =
			typeof parsed.startHour === "number"
				? parsed.startHour
				: DEFAULT_WORK_CALENDAR.startHour;
		const endHour =
			typeof parsed.endHour === "number"
				? parsed.endHour
				: DEFAULT_WORK_CALENDAR.endHour;
		return {
			weekend,
			holidays,
			startHour,
			endHour: endHour > startHour ? endHour : DEFAULT_WORK_CALENDAR.endHour,
		};
	} catch (error) {
		// 配置写坏时用缺省日历继续跑，但必须留痕：否则时限与升级会静默按缺省口径计算
		logger.warn(
			{ err: error, key: WORK_CALENDAR_CONFIG_KEY },
			"审批工作日历配置解析失败，本次按缺省日历计算",
		);
		return DEFAULT_WORK_CALENDAR;
	}
}

/** 取生效的工作日历（配置读取本身有缓存，可高频调用） */
export async function getApprovalWorkCalendar(): Promise<WorkCalendar> {
	return parseCalendar(await getConfig(WORK_CALENDAR_CONFIG_KEY));
}

/** 从 now 起推进 hours 小时，按口径返回截止时刻 */
export async function resolveApprovalDueAt(
	hours: number,
	calendar: CalendarMode | undefined,
	from: Date = new Date(),
): Promise<Date> {
	if (calendar === "workday") {
		return addWorkHours(from, hours, await getApprovalWorkCalendar());
	}
	return new Date(from.getTime() + hours * 60 * 60 * 1000);
}

/** 读取工作日历设置（给管理页回显，格式与配置一致） */
export async function getApprovalWorkCalendarSettings(): Promise<WorkCalendar> {
	return getApprovalWorkCalendar();
}

/** 保存工作日历：写系统配置并校验取值范围，避免把非法日历写进去 */
export async function saveApprovalWorkCalendar(
	calendar: WorkCalendar,
): Promise<void> {
	const startHour = clampHour(calendar.startHour);
	const endHour = clampHour(calendar.endHour);
	if (endHour <= startHour) {
		throw new Error("工作时段结束时间必须晚于开始时间");
	}
	const weekend = [...new Set(calendar.weekend)].filter(
		(day) => Number.isInteger(day) && day >= 0 && day <= 6,
	);
	const holidays = [...new Set(calendar.holidays)]
		.filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item))
		.sort();
	await upsertConfig(
		WORK_CALENDAR_CONFIG_KEY,
		JSON.stringify({ weekend, holidays, startHour, endHour }),
		"审批工作日历：周末规则、节假日与每日工作时段（JSON）",
		"json",
		"approval",
	);
}

/** 小时值收敛到 0–24 */
function clampHour(hour: number): number {
	if (!Number.isFinite(hour)) return WORK_CALENDAR_MIDNIGHT;
	return Math.min(24, Math.max(0, Math.floor(hour)));
}

/** 非法输入时的兜底小时 */
const WORK_CALENDAR_MIDNIGHT = 0;
