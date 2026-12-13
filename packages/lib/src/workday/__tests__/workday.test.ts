/**
 * 工作日历纯计算：判定、推进与非法配置的失败方式
 *
 * 全部用本地时间构造日期，避免运行环境时区影响断言。
 */
import { describe, expect, it } from "vitest";
import {
	addWorkHours,
	DEFAULT_WORK_CALENDAR,
	isWorkday,
	isWorkingMoment,
	nextWorkingMoment,
	type WorkCalendar,
} from "../index";

/** 本地时间构造（month 从 1 开始） */
const local = (
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
) => new Date(year, month - 1, day, hour, minute, 0, 0);

const dateKey = (date: Date) =>
	`${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}-${`${date.getDate()}`.padStart(2, "0")}`;

/** 2026-01-05 是周一，2026-01-10 是周六 */
const MONDAY = (hour = 9) => local(2026, 1, 5, hour, 0);

describe("workday", () => {
	it("缺省日历：周一至周五 9:00–18:00，无节假日", () => {
		expect(DEFAULT_WORK_CALENDAR).toEqual({
			weekend: [0, 6],
			holidays: [],
			startHour: 9,
			endHour: 18,
		});
	});

	describe("isWorkday", () => {
		it("周一至周五是工作日，周末不是", () => {
			expect(isWorkday(MONDAY(), DEFAULT_WORK_CALENDAR)).toBe(true);
			expect(isWorkday(local(2026, 1, 10), DEFAULT_WORK_CALENDAR)).toBe(false);
		});

		it("节假日不是工作日", () => {
			const calendar: WorkCalendar = {
				...DEFAULT_WORK_CALENDAR,
				holidays: ["2026-01-05"],
			};
			expect(isWorkday(MONDAY(), calendar)).toBe(false);
		});
	});

	describe("isWorkingMoment", () => {
		it("工作时段内为真，时段前后为假", () => {
			expect(isWorkingMoment(MONDAY(8), DEFAULT_WORK_CALENDAR)).toBe(false);
			expect(isWorkingMoment(MONDAY(9), DEFAULT_WORK_CALENDAR)).toBe(true);
			expect(isWorkingMoment(MONDAY(17), DEFAULT_WORK_CALENDAR)).toBe(true);
			expect(isWorkingMoment(MONDAY(18), DEFAULT_WORK_CALENDAR)).toBe(false);
		});

		it("非工作日任何时刻都为假", () => {
			expect(
				isWorkingMoment(local(2026, 1, 10, 10), DEFAULT_WORK_CALENDAR),
			).toBe(false);
		});
	});

	describe("nextWorkingMoment", () => {
		it("已在工作时刻时原样返回", () => {
			const from = MONDAY(10);
			expect(nextWorkingMoment(from, DEFAULT_WORK_CALENDAR).getTime()).toBe(
				from.getTime(),
			);
		});

		it("工作日前置时推进到当天开始时刻", () => {
			const next = nextWorkingMoment(MONDAY(6), DEFAULT_WORK_CALENDAR);
			expect(next.getHours()).toBe(DEFAULT_WORK_CALENDAR.startHour);
			expect(dateKey(next)).toBe("2026-01-05");
		});

		it("下班后推进到下一个工作日开始", () => {
			const next = nextWorkingMoment(MONDAY(20), DEFAULT_WORK_CALENDAR);
			expect(dateKey(next)).toBe("2026-01-06");
			expect(next.getHours()).toBe(DEFAULT_WORK_CALENDAR.startHour);
		});

		it("周末推进到周一", () => {
			const next = nextWorkingMoment(
				local(2026, 1, 10, 12),
				DEFAULT_WORK_CALENDAR,
			);
			expect(dateKey(next)).toBe("2026-01-12");
		});

		it("工作时段不合法时抛错而不是返回荒诞日期", () => {
			expect(() =>
				nextWorkingMoment(MONDAY(10), {
					...DEFAULT_WORK_CALENDAR,
					startHour: 18,
					endHour: 9,
				}),
			).toThrow(/工作时段不合法/);
		});

		it("日历排除了所有日期时抛错", () => {
			expect(() =>
				nextWorkingMoment(MONDAY(10), {
					...DEFAULT_WORK_CALENDAR,
					weekend: [0, 1, 2, 3, 4, 5, 6],
				}),
			).toThrow(/超出上限/);
		});
	});

	describe("addWorkHours", () => {
		it("非正数时长原样返回", () => {
			const from = MONDAY(10);
			expect(addWorkHours(from, 0, DEFAULT_WORK_CALENDAR).getTime()).toBe(
				from.getTime(),
			);
			expect(addWorkHours(from, -3, DEFAULT_WORK_CALENDAR).getTime()).toBe(
				from.getTime(),
			);
		});

		it("工作时段内按时长推进", () => {
			const due = addWorkHours(MONDAY(9), 3, DEFAULT_WORK_CALENDAR);
			expect(due.getHours()).toBe(12);
			expect(dateKey(due)).toBe("2026-01-05");
		});

		it("跨越下班时间时落到下一个工作时段（不会停在夜里）", () => {
			const due = addWorkHours(MONDAY(17), 2, DEFAULT_WORK_CALENDAR);
			expect(isWorkingMoment(due, DEFAULT_WORK_CALENDAR)).toBe(true);
			expect(dateKey(due)).toBe("2026-01-06");
		});

		it("周五下班后推进跨过周末", () => {
			const friday = local(2026, 1, 9, 17, 30);
			const due = addWorkHours(friday, 1, DEFAULT_WORK_CALENDAR);
			expect(isWorkingMoment(due, DEFAULT_WORK_CALENDAR)).toBe(true);
			expect(dateKey(due)).toBe("2026-01-12");
		});

		it("跳过配置的节假日", () => {
			const calendar: WorkCalendar = {
				...DEFAULT_WORK_CALENDAR,
				holidays: ["2026-01-06"],
			};
			const due = addWorkHours(MONDAY(17), 2, calendar);
			expect(dateKey(due)).toBe("2026-01-07");
		});

		it("起始时刻在非工作时段时先对齐到工作时段", () => {
			const due = addWorkHours(MONDAY(6), 1, DEFAULT_WORK_CALENDAR);
			expect(dateKey(due)).toBe("2026-01-05");
			expect(due.getHours()).toBe(10);
		});
	});
});
