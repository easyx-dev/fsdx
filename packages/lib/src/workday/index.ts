/**
 * 工作日历纯计算：按「工作日 + 每日工作时段」推进时长
 *
 * 审批时限与超时升级需要「8 个工作小时」而不是自然小时，否则跨夜与跨周末会失真。
 * 日历数据（周末规则、节假日、工作时段）由宿主注入，这里只做纯计算。
 */

/** 工作日历定义 */
export interface WorkCalendar {
	/** 每周休息日：0 = 周日 … 6 = 周六 */
	readonly weekend: readonly number[];
	/** 节假日日期（本地日期字符串 YYYY-MM-DD） */
	readonly holidays: readonly string[];
	/** 工作日开始小时（含） */
	readonly startHour: number;
	/** 工作日结束小时（不含） */
	readonly endHour: number;
}

/** 缺省日历：周一至周五 9:00–18:00，无节假日 */
export const DEFAULT_WORK_CALENDAR: WorkCalendar = {
	weekend: [0, 6],
	holidays: [],
	startHour: 9,
	endHour: 18,
};

/** 单次推进的最大迭代步数：超过即认为日历配置异常，直接抛错而不是返回荒诞日期 */
const MAX_STEPS = 24 * 366 * 2;

/**
 * 日历不变式：工作时段必须非空
 *
 * `endHour <= startHour` 时「下一个工作时刻」会陷入每天只前进一次的死循环，
 * 最终产出一个几百年后的时间；入口即拒绝，让配置错误在写入/调用处暴露。
 */
function assertCalendar(calendar: WorkCalendar): void {
	if (calendar.endHour <= calendar.startHour) {
		throw new Error(
			`工作日历的工作时段不合法：endHour(${calendar.endHour}) 必须大于 startHour(${calendar.startHour})`,
		);
	}
}

/** 迭代超限：日历配置把所有日期都排除掉了（如周末包含 7 天） */
function exhausted(): never {
	throw new Error(
		"工作日历推算超出上限，请检查周末与节假日配置是否排除了全部日期",
	);
}

function dateKey(date: Date): string {
	const year = date.getFullYear();
	const month = `${date.getMonth() + 1}`.padStart(2, "0");
	const day = `${date.getDate()}`.padStart(2, "0");
	return `${year}-${month}-${day}`;
}

/** 某天是否为工作日 */
export function isWorkday(date: Date, calendar: WorkCalendar): boolean {
	if (calendar.weekend.includes(date.getDay())) return false;
	return !calendar.holidays.includes(dateKey(date));
}

/** 某时刻是否落在工作时段内 */
export function isWorkingMoment(date: Date, calendar: WorkCalendar): boolean {
	if (!isWorkday(date, calendar)) return false;
	const hour = date.getHours();
	return hour >= calendar.startHour && hour < calendar.endHour;
}

/** 把时刻推进到下一个工作时段起点（已是工作时刻则原样返回） */
export function nextWorkingMoment(date: Date, calendar: WorkCalendar): Date {
	assertCalendar(calendar);
	const cursor = new Date(date);
	for (let step = 0; step < MAX_STEPS; step += 1) {
		if (isWorkday(cursor, calendar)) {
			const hour = cursor.getHours();
			if (hour < calendar.startHour) {
				cursor.setHours(calendar.startHour, 0, 0, 0);
				return cursor;
			}
			if (hour < calendar.endHour) return cursor;
			// 当天已过工作时间：跳到次日 0 点，再判断
			cursor.setDate(cursor.getDate() + 1);
			cursor.setHours(0, 0, 0, 0);
			continue;
		}
		cursor.setDate(cursor.getDate() + 1);
		cursor.setHours(0, 0, 0, 0);
	}
	return exhausted();
}

/**
 * 从 from 起推进 hours 个工作小时，返回截止时刻
 *
 * 按 1 小时步进：处于工作时段内才消耗额度，跨夜、周末与节假日自动跳过。
 */
export function addWorkHours(
	from: Date,
	hours: number,
	calendar: WorkCalendar = DEFAULT_WORK_CALENDAR,
): Date {
	if (hours <= 0) return new Date(from);
	const cursor = nextWorkingMoment(from, calendar);
	let remaining = Math.ceil(hours);
	for (let step = 0; step < MAX_STEPS && remaining > 0; step += 1) {
		if (isWorkingMoment(cursor, calendar)) {
			remaining -= 1;
			cursor.setHours(cursor.getHours() + 1);
			if (remaining === 0) {
				// 额度用尽的时刻可能正好跨过下班时间（如 17:30 + 1 小时），
				// 落到下一个工作时段，避免把截止时间算在夜里/周末
				return isWorkingMoment(cursor, calendar)
					? cursor
					: nextWorkingMoment(cursor, calendar);
			}
			continue;
		}
		cursor.setTime(cursor.getTime() + 60 * 60 * 1000);
		if (!isWorkingMoment(cursor, calendar)) {
			cursor.setTime(nextWorkingMoment(cursor, calendar).getTime());
		}
	}
	return exhausted();
}
