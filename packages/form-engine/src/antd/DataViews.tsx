/**
 * 数据视图：看板 / 日历 / 画廊
 *
 * 与表格视图共用同一份数据行与列口径，只是呈现方式不同：
 * - 看板：按选项字段分组为列
 * - 日历：按日期字段归到月内日期（简单按月分组展示，不引入日历组件依赖）
 * - 画廊：按图片字段铺卡片
 *
 * 这三者是「同一份数据的不同入口」，因此不各自发请求，只消费调用方已取回的行。
 */

import { Card, Empty, Space, Tag, Typography, theme } from "antd";
import dayjs from "dayjs";
import type { FormField, FormSchema } from "../schema/form.types";
import { flattenFields, formatFieldDisplayValue } from "../schema/normalize";

export interface DataViewProps {
	schema: FormSchema;
	rows: ReadonlyArray<Record<string, unknown>>;
	refLabels?: Readonly<Record<string, string>>;
	/** 标题字段（缺省用表单的 titleFieldKey 或第一列） */
	titleField?: string;
	onOpen?: (row: Record<string, unknown>) => void;
}

/** 取标题文本 */
function rowTitle(
	schema: FormSchema,
	row: Record<string, unknown>,
	titleField?: string,
): string {
	const key = titleField ?? schema.titleFieldKey;
	if (key) {
		const value = row[key];
		if (value !== null && value !== undefined && value !== "")
			return String(value);
	}
	return `记录 ${String(row.id ?? "").slice(0, 8)}`;
}

/** 按选项字段分组：看板 */
export function KanbanView(
	props: DataViewProps & { groupField?: string; schema: FormSchema },
) {
	const fields = flattenFields(props.schema.fields);
	const groupField =
		props.groupField ??
		fields.find(
			(field) =>
				field.type === "select" ||
				field.type === "radio" ||
				field.type === "multiSelect" ||
				field.type === "checkbox",
		)?.key;

	if (!groupField) {
		return <Empty description="需要至少一个选项字段才能使用看板视图" />;
	}

	const field = fields.find((item) => item.key === groupField);
	const options = field?.options?.length
		? field.options
		: [{ label: "未分类", value: "__empty" }];

	const columns = options.map((option) => ({
		option,
		rows: props.rows.filter((row) => {
			const value = row[groupField];
			const list = Array.isArray(value)
				? value.map(String)
				: [String(value ?? "")];
			return list.includes(option.value);
		}),
	}));

	return (
		<div
			style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 8 }}
		>
			{columns.map((column) => (
				<div
					key={column.option.value}
					style={{ minWidth: 240, flex: "0 0 240px" }}
				>
					<div style={{ marginBottom: 8 }}>
						<Tag>
							{column.option.label}（{column.rows.length}）
						</Tag>
					</div>
					<Space orientation="vertical" style={{ width: "100%" }} size={8}>
						{column.rows.length === 0 && (
							<Typography.Text type="secondary" style={{ fontSize: 12 }}>
								暂无卡片
							</Typography.Text>
						)}
						{column.rows.map((row) => (
							<Card
								key={String(row.id)}
								size="small"
								hoverable={Boolean(props.onOpen)}
								onClick={() => props.onOpen?.(row)}
							>
								<Typography.Text strong>
									{rowTitle(props.schema, row, props.titleField)}
								</Typography.Text>
							</Card>
						))}
					</Space>
				</div>
			))}
		</div>
	);
}

/** 按月日历视图：按日期字段归组 */
export function CalendarView(props: DataViewProps & { dateField?: string }) {
	const fields = flattenFields(props.schema.fields);
	const dateField =
		props.dateField ??
		fields.find((field) => field.type === "date" || field.type === "datetime")
			?.key;

	if (!dateField) {
		return <Empty description="需要至少一个日期字段才能使用日历视图" />;
	}

	const groups = new Map<string, Array<Record<string, unknown>>>();
	for (const row of props.rows) {
		const raw = row[dateField];
		const day = raw ? dayjs(String(raw)).format("YYYY-MM-DD") : "未填日期";
		const list = groups.get(day) ?? [];
		list.push(row);
		groups.set(day, list);
	}

	return (
		<Space orientation="vertical" style={{ width: "100%" }} size={10}>
			{[...groups.entries()]
				.sort(([left], [right]) => left.localeCompare(right))
				.map(([day, rows]) => (
					<Card key={day} size="small" title={day}>
						<Space wrap size={8}>
							{rows.map((row) => (
								<Tag
									key={String(row.id)}
									style={{ cursor: props.onOpen ? "pointer" : "default" }}
									onClick={() => props.onOpen?.(row)}
								>
									{rowTitle(props.schema, row, props.titleField)}
								</Tag>
							))}
						</Space>
					</Card>
				))}
			{groups.size === 0 && <Empty description="暂无数据" />}
		</Space>
	);
}

/** 画廊视图：图片字段铺卡片 */
export function GalleryView(props: DataViewProps & { imageField?: string }) {
	const { token } = theme.useToken();
	const fields = flattenFields(props.schema.fields);
	const imageField =
		props.imageField ?? fields.find((field) => field.type === "image")?.key;

	if (!imageField) {
		return <Empty description="需要至少一个图片字段才能使用画廊视图" />;
	}

	if (props.rows.length === 0) return <Empty description="暂无数据" />;

	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
				gap: 12,
			}}
		>
			{props.rows.map((row) => {
				const raw = row[imageField];
				const firstId = Array.isArray(raw) ? raw[0] : raw;
				return (
					<Card
						key={String(row.id)}
						size="small"
						hoverable={Boolean(props.onOpen)}
						onClick={() => props.onOpen?.(row)}
					>
						<div
							style={{
								height: 120,
								background: token.colorFillQuaternary,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								marginBottom: 8,
							}}
						>
							<Typography.Text type="secondary" style={{ fontSize: 12 }}>
								{firstId ? String(firstId).slice(0, 12) : "无图片"}
							</Typography.Text>
						</div>
						<Typography.Text strong>
							{rowTitle(props.schema, row, props.titleField)}
						</Typography.Text>
					</Card>
				);
			})}
		</div>
	);
}

/** 视图类型 */
export const DATA_VIEW_TYPES = [
	"table",
	"kanban",
	"calendar",
	"gallery",
] as const;
export type DataViewType = (typeof DATA_VIEW_TYPES)[number];

/** 字段类型 → 视图适用性提示（数据页切换视图时说明为何不可用） */
export function viewRequirement(type: DataViewType): string | null {
	switch (type) {
		case "kanban":
			return "需要至少一个选项字段（下拉 / 单选 / 多选）";
		case "calendar":
			return "需要至少一个日期字段";
		case "gallery":
			return "需要至少一个图片字段";
		default:
			return null;
	}
}

/** 供视图渲染读取字段标签 */
export function fieldLabelOf(schema: FormSchema, key: string): string {
	const field: FormField | undefined = flattenFields(schema.fields).find(
		(item) => item.key === key,
	);
	return field?.label ?? key;
}

/** 供画廊/看板做值格式化（与详情/导出同口径） */
export function displayValue(
	schema: FormSchema,
	key: string,
	value: unknown,
	refLabels?: Readonly<Record<string, string>>,
): string {
	const field = flattenFields(schema.fields).find((item) => item.key === key);
	if (!field)
		return value === null || value === undefined ? "—" : String(value);
	return formatFieldDisplayValue(field, value, { refLabels });
}
