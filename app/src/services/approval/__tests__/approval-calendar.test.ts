/**
 * 审批时限与工作日历：配置解析、自然小时与工作日两种口径
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetConfig, mockUpsertConfig } = vi.hoisted(() => ({
	mockGetConfig: vi.fn(),
	mockUpsertConfig: vi.fn(),
}));

vi.mock("#/shared-services/config/config.server", () => ({
	getConfig: mockGetConfig,
	upsertConfig: mockUpsertConfig,
}));

const {
	WORK_CALENDAR_CONFIG_KEY,
	getApprovalWorkCalendar,
	getApprovalWorkCalendarSettings,
	resolveApprovalDueAt,
	saveApprovalWorkCalendar,
} = await import("../approval-calendar.server");

/** 构造本地时间的日期，避免受运行环境时区影响 */
const local = (
	year: number,
	month: number,
	day: number,
	hour = 0,
	minute = 0,
) => new Date(year, month - 1, day, hour, minute, 0, 0);

const dateKey = (date: Date) =>
	`${date.getFullYear()}-${`${date.getMonth() + 1}`.padStart(2, "0")}-${`${date.getDate()}`.padStart(2, "0")}`;

describe("approval-calendar", () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	describe("getApprovalWorkCalendar", () => {
		it("未配置时使用缺省日历（周一至周五 9-18 点）", async () => {
			mockGetConfig.mockResolvedValue(null);
			const calendar = await getApprovalWorkCalendar();
			expect(calendar).toEqual({
				weekend: [0, 6],
				holidays: [],
				startHour: 9,
				endHour: 18,
			});
			expect(mockGetConfig).toHaveBeenCalledWith(WORK_CALENDAR_CONFIG_KEY);
		});

		it("按配置解析周末、节假日与工作时段", async () => {
			mockGetConfig.mockResolvedValue(
				JSON.stringify({
					weekend: [5, 6],
					holidays: ["2026-01-01"],
					startHour: 8,
					endHour: 17,
				}),
			);
			const calendar = await getApprovalWorkCalendar();
			expect(calendar.weekend).toEqual([5, 6]);
			expect(calendar.holidays).toEqual(["2026-01-01"]);
			expect(calendar.startHour).toBe(8);
			expect(calendar.endHour).toBe(17);
		});

		it("配置不是合法 JSON 时回退缺省日历", async () => {
			mockGetConfig.mockResolvedValue("{not-json");
			const calendar = await getApprovalWorkCalendar();
			expect(calendar.weekend).toEqual([0, 6]);
			expect(calendar.holidays).toEqual([]);
		});

		it("过滤非法周末值，并在结束时间不合法时回退", async () => {
			mockGetConfig.mockResolvedValue(
				JSON.stringify({ weekend: [6, 9, "x"], startHour: 10, endHour: 9 }),
			);
			const calendar = await getApprovalWorkCalendar();
			expect(calendar.weekend).toEqual([6]);
			expect(calendar.endHour).toBe(18);
		});
	});

	describe("resolveApprovalDueAt", () => {
		it("自然小时：直接按毫秒推进", async () => {
			const from = local(2026, 1, 5, 9, 0);
			const due = await resolveApprovalDueAt(3, "natural", from);
			expect(due.getTime() - from.getTime()).toBe(3 * 60 * 60 * 1000);
		});

		it("未指定口径时同样按自然小时处理", async () => {
			const from = local(2026, 1, 5, 9, 0);
			const due = await resolveApprovalDueAt(1, undefined, from);
			expect(due.getTime() - from.getTime()).toBe(60 * 60 * 1000);
		});

		it("工作日小时：跨到下一工作日且落在工作时段内", async () => {
			mockGetConfig.mockResolvedValue(null);
			// 2026-01-05 是周一，从 17:00 起推进 2 个工作小时应落到周二上午
			const from = local(2026, 1, 5, 17, 0);
			const due = await resolveApprovalDueAt(2, "workday", from);
			expect(due.getDay()).toBe(2);
			expect(due.getHours()).toBeGreaterThanOrEqual(9);
			expect(due.getHours()).toBeLessThanOrEqual(18);
			expect(due.getTime()).toBeGreaterThan(from.getTime());
		});

		it("工作日小时：跳过配置的节假日", async () => {
			const holiday = local(2026, 1, 6, 0, 0);
			mockGetConfig.mockResolvedValue(
				JSON.stringify({ weekend: [0, 6], holidays: [dateKey(holiday)] }),
			);
			// 周一 17:00 起推进 2 小时：周二整天是节假日，应落到周三
			const from = local(2026, 1, 5, 17, 0);
			const due = await resolveApprovalDueAt(2, "workday", from);
			expect(due.getDay()).toBe(3);
		});
	});

	describe("getApprovalWorkCalendarSettings", () => {
		it("回显当前生效的日历", async () => {
			mockGetConfig.mockResolvedValue(
				JSON.stringify({
					weekend: [6],
					holidays: [],
					startHour: 9,
					endHour: 18,
				}),
			);
			await expect(getApprovalWorkCalendarSettings()).resolves.toEqual({
				weekend: [6],
				holidays: [],
				startHour: 9,
				endHour: 18,
			});
		});
	});

	describe("saveApprovalWorkCalendar", () => {
		it("归一化后写入系统配置", async () => {
			mockUpsertConfig.mockResolvedValue(undefined);
			await saveApprovalWorkCalendar({
				weekend: [6, 6, 3],
				holidays: ["2026-02-17", "2026-01-01", "bad", "2026-01-01"],
				startHour: 9.6,
				endHour: 18,
			});
			expect(mockUpsertConfig).toHaveBeenCalledWith(
				WORK_CALENDAR_CONFIG_KEY,
				JSON.stringify({
					weekend: [6, 3],
					holidays: ["2026-01-01", "2026-02-17"],
					startHour: 9,
					endHour: 18,
				}),
				expect.any(String),
				"json",
				"approval",
			);
		});

		it("结束时间不晚于开始时间时拒绝保存", async () => {
			await expect(
				saveApprovalWorkCalendar({
					weekend: [0, 6],
					holidays: [],
					startHour: 18,
					endHour: 9,
				}),
			).rejects.toThrow(/结束时间必须晚于开始时间/);
			expect(mockUpsertConfig).not.toHaveBeenCalled();
		});

		it("非法小时值被收敛到 0–24", async () => {
			mockUpsertConfig.mockResolvedValue(undefined);
			await saveApprovalWorkCalendar({
				weekend: [],
				holidays: [],
				startHour: Number.NaN,
				endHour: 30,
			});
			const payload = JSON.parse(mockUpsertConfig.mock.calls[0][1] as string);
			expect(payload.startHour).toBe(0);
			expect(payload.endHour).toBe(24);
		});
	});
});
