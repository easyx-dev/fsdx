/**
 * 审批工作日历：周末规则、节假日与每日工作时段
 *
 * 「工作日小时」口径的时限与超时升级都按这份日历换算，因此这里只维护一份配置，
 * 供所有节点复用。
 */

import { message } from "@fsdx/ui-spa/antd-static";
import { createFileRoute } from "@tanstack/react-router";
import {
	Button,
	Card,
	Checkbox,
	Input,
	InputNumber,
	Space,
	Typography,
} from "antd";
import { useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	getApprovalCalendarSFn,
	saveApprovalCalendarSFn,
} from "#/client/sfns/approval-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

interface CalendarForm {
	weekend: number[];
	holidays: string[];
	startHour: number;
	endHour: number;
}

const WEEK_OPTIONS = [
	{ value: 1, label: "周一" },
	{ value: 2, label: "周二" },
	{ value: 3, label: "周三" },
	{ value: 4, label: "周四" },
	{ value: 5, label: "周五" },
	{ value: 6, label: "周六" },
	{ value: 0, label: "周日" },
];

export const Route = createFileRoute(
	"/portal/_portal/manage/approval/calendar",
)({
	loader: async () => getApprovalCalendarSFn(),
	component: ApprovalCalendarPage,
});

function ApprovalCalendarPage() {
	const initial = Route.useLoaderData() as unknown as CalendarForm;
	const [form, setForm] = useState<CalendarForm>({
		weekend: [...(initial.weekend ?? [])],
		holidays: [...(initial.holidays ?? [])],
		startHour: initial.startHour ?? 9,
		endHour: initial.endHour ?? 18,
	});
	const [holidayText, setHolidayText] = useState(
		(initial.holidays ?? []).join("\n"),
	);
	const [saving, setSaving] = useState(false);

	const save = async (): Promise<void> => {
		setSaving(true);
		const holidays = holidayText
			.split(/[\s,，]+/)
			.map((item) => item.trim())
			.filter(Boolean);
		const [, err] = await sfnUnwrap(
			saveApprovalCalendarSFn({ data: { ...form, holidays } }),
			{ error: "保存失败" },
		);
		setSaving(false);
		if (err) return;
		message.success("已保存，新的时限计算立即生效");
	};

	return (
		<PortalPage>
			<Space direction="vertical" size={16} className="w-full">
				<div className="flex items-center justify-between">
					<Typography.Title level={4} className="!mb-0">
						工作日历
					</Typography.Title>
					<Button type="primary" loading={saving} onClick={() => void save()}>
						保存
					</Button>
				</div>
				<Typography.Text type="secondary">
					节点时限与超时升级选择「工作日小时」口径时按这份日历换算；
					未配置时按周一至周五 9:00–18:00 计算。
				</Typography.Text>

				<Card size="small" title="每周休息日">
					<Checkbox.Group
						options={WEEK_OPTIONS}
						value={form.weekend}
						onChange={(values) =>
							setForm((prev) => ({
								...prev,
								weekend: values as number[],
							}))
						}
					/>
				</Card>

				<Card size="small" title="每日工作时段">
					<Space size={12} align="center">
						<InputNumber
							min={0}
							max={24}
							addonAfter="点开始"
							value={form.startHour}
							onChange={(value) =>
								setForm((prev) => ({
									...prev,
									startHour: value ?? prev.startHour,
								}))
							}
						/>
						<InputNumber
							min={0}
							max={24}
							addonAfter="点结束"
							value={form.endHour}
							onChange={(value) =>
								setForm((prev) => ({
									...prev,
									endHour: value ?? prev.endHour,
								}))
							}
						/>
					</Space>
				</Card>

				<Card size="small" title="节假日">
					<Space direction="vertical" size={8} className="w-full">
						<Typography.Text type="secondary" className="text-[12px]">
							每行一个日期（YYYY-MM-DD），也可用逗号分隔。
						</Typography.Text>
						<Input.TextArea
							value={holidayText}
							onChange={(event) => {
								setHolidayText(event.target.value);
								setForm((prev) => ({
									...prev,
									holidays: event.target.value
										.split(/[\s,，]+/)
										.map((item) => item.trim())
										.filter(Boolean),
								}));
							}}
							autoSize={{ minRows: 6, maxRows: 14 }}
							placeholder={"2026-01-01\n2026-02-17"}
						/>
					</Space>
				</Card>
			</Space>
		</PortalPage>
	);
}
