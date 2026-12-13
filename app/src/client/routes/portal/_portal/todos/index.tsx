/**
 * 门户「我的待办」：复用表单引擎的 TodoList（数据由门户 SFn 按本人过滤）
 */
import { type TodoDisplayItem, TodoList } from "@fsdx/form-engine/antd";
import { message } from "@fsdx/ui-spa/antd-static";
import {
	createFileRoute,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { Segmented, Space, Typography } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import { PortalPage } from "#/client/components/portal";
import {
	listPortalTodosSFn,
	setPortalTodoStatusSFn,
} from "#/client/sfns/form-engine-portal.functions";
import { sfnUnwrap } from "#/utils/sfn-error";
export const Route = createFileRoute("/portal/_portal/todos/")({
	// loader 内错误交由路由 errorComponent 兜底
	loader: async () =>
		listPortalTodosSFn({ data: { status: "pending", page: 1, pageSize: 50 } }),
	component: PortalTodosPage,
});

/** 待办记录 → TodoList 展示项（时间统一 ISO 字符串） */
function toDisplayItem(record: {
	id: string;
	title: string;
	source: TodoDisplayItem["source"];
	status: TodoDisplayItem["status"];
	definitionName?: string;
	dueAt?: string | Date | null;
	createdAt?: string | Date;
	link?: string | null;
	approvalTaskId?: string | null;
}): TodoDisplayItem {
	return {
		id: record.id,
		title: record.title,
		source: record.source,
		status: record.status,
		definitionName: record.definitionName,
		dueAt: record.dueAt ? new Date(record.dueAt).toISOString() : null,
		createdAt: record.createdAt
			? new Date(record.createdAt).toISOString()
			: undefined,
		link: record.link,
		approvalTaskId: record.approvalTaskId,
	};
}

interface PortalTodoRow {
	id: string;
	title: string;
	source: TodoDisplayItem["source"];
	status: TodoDisplayItem["status"];
	definitionName?: string;
	definitionId?: string | null;
	instanceId?: string | null;
	dueAt?: string | Date | null;
	createdAt?: string | Date;
	link?: string | null;
	approvalTaskId?: string | null;
}

function PortalTodosPage() {
	const initial = Route.useLoaderData();
	const navigate = useNavigate();
	const router = useRouter();
	const [status, setStatus] = useState<"pending" | "done">("pending");
	const [records, setRecords] = useState<PortalTodoRow[]>(
		initial.records as PortalTodoRow[],
	);
	const [loading, setLoading] = useState(false);

	const load = useCallback(async (nextStatus: "pending" | "done") => {
		setLoading(true);
		const [result, err] = await sfnUnwrap(
			listPortalTodosSFn({
				data: { status: nextStatus, page: 1, pageSize: 50 },
			}),
			{ error: "读取待办失败" },
		);
		setLoading(false);
		if (err || !result) return;
		setRecords(result.records as PortalTodoRow[]);
	}, []);

	// 首次挂载用 loader 数据，切换筛选时才重新取数（含切回待处理）
	const mounted = useRef(false);
	useEffect(() => {
		if (!mounted.current) {
			mounted.current = true;
			return;
		}
		void load(status);
	}, [status, load]);

	const handleOpen = (item: TodoDisplayItem) => {
		const record = records.find((row) => row.id === item.id);
		// 审批待办：直达处理页并带上任务 id
		if (record?.approvalTaskId && record.link) {
			const [path, query] = record.link.split("?");
			const instanceId = path.split("/").filter(Boolean).pop();
			const taskId = new URLSearchParams(query).get("task");
			if (instanceId) {
				void navigate({
					to: "/portal/approvals/$instanceId",
					params: { instanceId },
					search: taskId ? { task: taskId } : {},
				});
				return;
			}
		}
		if (record?.instanceId) {
			void navigate({
				to: "/portal/instances/$id",
				params: { id: record.instanceId },
			});
			return;
		}
		if (record?.definitionId) {
			void navigate({
				to: "/portal/form-engine/$id",
				params: { id: record.definitionId },
			});
		}
	};

	const handleComplete = async (item: TodoDisplayItem) => {
		const [, err] = await sfnUnwrap(
			setPortalTodoStatusSFn({ data: { id: item.id, status: "done" } }),
			{ error: "操作失败" },
		);
		if (err) return;
		message.success("已标记完成");
		await router.invalidate();
		setStatus("pending");
		await load("pending");
	};

	return (
		<PortalPage>
			<Space orientation="vertical" size={16} style={{ width: "100%" }}>
				<div>
					<Typography.Title level={4} style={{ marginBottom: 4 }}>
						我的待办
					</Typography.Title>
					<Typography.Text type="secondary">
						指派给你的表单事项；完成后会从待处理列表移除
					</Typography.Text>
				</div>
				<Segmented
					value={status}
					onChange={(value) => setStatus(value as "pending" | "done")}
					options={[
						{ value: "pending", label: "待处理" },
						{ value: "done", label: "已完成" },
					]}
				/>
				<TodoList
					items={records.map(toDisplayItem)}
					loading={loading}
					onOpen={handleOpen}
					onComplete={handleComplete}
					emptyText="暂无待办"
				/>
			</Space>
		</PortalPage>
	);
}
