/**
 * 待办列表：通用待办抽象的表现层（与审批无关）
 *
 * 待办来源包括：负责人字段变更生成的待办、自动化指派、管理端手动派发，
 * 以及将来审批节点（source = approval）。组件只关心展示与回调，
 * 因此管理端与（将来的）OA 前台员工端可挂同一套组件而不重写。
 */

import { Badge, Empty, List, Space, Tag, Typography } from "antd";
import dayjs from "dayjs";

/** 待办条目 */
export interface TodoDisplayItem {
	id: string;
	title: string;
	/** 来源：指派 / 草稿 / 自动化 / 手动 / 审批（预留） */
	source: "assign" | "draft" | "automation" | "manual" | "approval";
	/** 待处理 / 已完成 / 已忽略 */
	status: "pending" | "done" | "dismissed";
	/** 所属表单名（便于用户识别业务） */
	definitionName?: string;
	/** 截止时间（ISO 字符串） */
	dueAt?: string | null;
	createdAt?: string;
	/** 直达地址（审批任务等）：优先于按 instanceId 推断 */
	link?: string | null;
	/** 审批任务 id：点击时用于定位具体任务 */
	approvalTaskId?: string | null;
}

const SOURCE_LABELS: Record<TodoDisplayItem["source"], string> = {
	assign: "指派",
	draft: "草稿",
	automation: "自动",
	manual: "派发",
	approval: "审批",
};

export interface TodoListProps {
	items: readonly TodoDisplayItem[];
	loading?: boolean;
	/** 点击条目（通常跳转到表单实例详情） */
	onOpen?: (item: TodoDisplayItem) => void;
	/** 标记完成 */
	onComplete?: (item: TodoDisplayItem) => void;
	/** 逾期判断基准，缺省为当前时间 */
	now?: string;
	emptyText?: string;
}

/** 是否已逾期：仅对未完成且设置了截止时间的待办提示 */
function isOverdue(item: TodoDisplayItem, now: string): boolean {
	if (item.status !== "pending" || !item.dueAt) return false;
	return dayjs(item.dueAt).isBefore(dayjs(now));
}

export function TodoList(props: TodoListProps) {
	const { items, loading, onOpen, onComplete, emptyText } = props;
	const now = props.now ?? dayjs().format("YYYY-MM-DD HH:mm:ss");

	if (!loading && items.length === 0) {
		return <Empty description={emptyText ?? "暂无待办"} />;
	}

	return (
		<List
			loading={loading}
			dataSource={items as TodoDisplayItem[]}
			renderItem={(item) => {
				const overdue = isOverdue(item, now);
				return (
					<List.Item
						actions={
							[
								onOpen && (
									<Typography.Link key="open" onClick={() => onOpen(item)}>
										去处理
									</Typography.Link>
								),
								onComplete && item.status === "pending" && (
									<Typography.Link key="done" onClick={() => onComplete(item)}>
										标记完成
									</Typography.Link>
								),
							].filter(Boolean) as React.ReactNode[]
						}
					>
						<List.Item.Meta
							title={
								<Space size={8} wrap>
									<Typography.Text delete={item.status === "done"}>
										{item.title}
									</Typography.Text>
									<Tag color="default">{SOURCE_LABELS[item.source]}</Tag>
									{item.definitionName && (
										<Typography.Text type="secondary">
											{item.definitionName}
										</Typography.Text>
									)}
									{overdue && <Badge status="error" text="已逾期" />}
								</Space>
							}
							description={
								<Space size={12} wrap>
									{item.dueAt && (
										<Typography.Text type="secondary">
											截止 {dayjs(item.dueAt).format("YYYY-MM-DD HH:mm")}
										</Typography.Text>
									)}
									{item.createdAt && (
										<Typography.Text type="secondary">
											创建 {dayjs(item.createdAt).format("YYYY-MM-DD HH:mm")}
										</Typography.Text>
									)}
								</Space>
							}
						/>
					</List.Item>
				);
			}}
		/>
	);
}
