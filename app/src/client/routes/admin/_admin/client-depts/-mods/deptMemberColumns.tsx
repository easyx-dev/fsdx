/**
 * 部门成员表格列定义
 *
 * 列宽合计 970（80+180+180+150+180+100+100），在双栏右栏预算 1139 之内；
 * 操作项收进「更多」，把低频的「设为主部门」与「移出部门」折叠起来。
 */
import { StarOutlined, UserDeleteOutlined } from "@ant-design/icons";
import {
	actionsWidth,
	COLUMN_WIDTH,
	ImageCell,
	TableOperate,
	type TableOperateMoreItem,
} from "@fsdx/ui-spa/table";
import { DeptCell, DictTag } from "#/client/components/admin";
import type { ClientUserListItem } from "#/services/client-user/client-user.server";

interface DeptMemberColumnsOptions {
	/** 当前选中部门；选中组织节点时为 null（成员操作不可用） */
	deptId: string | null;
	/** 设为主部门 */
	onSetPrimary: (record: ClientUserListItem) => Promise<void>;
	/** 移出当前部门 */
	onRemove: (record: ClientUserListItem) => Promise<void>;
	/** 权限开关：无权限的操作置灰并提示（服务端 guard 仍为唯一权威） */
	permissions: {
		edit: boolean;
	};
}

const NO_EDIT_PERMISSION = "无「编辑客户端组织」权限";

export function deptMemberColumns(options: DeptMemberColumnsOptions) {
	const { deptId, permissions } = options;

	/** 行内操作项：仅在用户确实归属当前部门时可用 */
	const buildActions = (record: ClientUserListItem): TableOperateMoreItem[] => {
		const belongs = !!deptId && record.deptIds.includes(deptId);
		const isPrimary = !!deptId && record.primaryDeptId === deptId;
		/** 未选部门 / 无权限 / 非本部门成员，三种置灰原因分别说明 */
		const reason = !permissions.edit
			? NO_EDIT_PERMISSION
			: !deptId
				? "请先在左侧选择部门"
				: "该用户不属于当前部门";
		return [
			{
				key: "setPrimary",
				label: "设为主部门",
				icon: <StarOutlined />,
				disabled: !permissions.edit || !belongs || isPrimary,
				disabledReason: isPrimary ? "该部门已是其主部门" : reason,
				onClick: () => void options.onSetPrimary(record),
			},
			{
				key: "remove",
				label: "移出部门",
				icon: <UserDeleteOutlined />,
				danger: true,
				disabled: !permissions.edit || !belongs,
				disabledReason: reason,
				onClick: () => void options.onRemove(record),
			},
		];
	};

	return [
		{
			title: "头像",
			key: "avatar",
			width: COLUMN_WIDTH.avatar,
			render: (_: unknown, record: ClientUserListItem) => (
				<ImageCell src={record.avatar ?? null} />
			),
		},
		{
			title: "用户名",
			dataIndex: "username",
			key: "username",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
		},
		{
			title: "邮箱",
			dataIndex: "email",
			key: "email",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
		},
		{
			title: "角色",
			key: "roleNames",
			width: COLUMN_WIDTH.tag,
			ellipsis: true,
			render: (_: unknown, record: ClientUserListItem) =>
				record.roleNames.length > 0 ? record.roleNames.join("、") : "—",
		},
		{
			title: "部门",
			key: "dept",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (_: unknown, record: ClientUserListItem) => (
				<DeptCell
					primaryDeptName={record.primaryDeptName}
					deptNames={record.deptNames}
					hasPrimary={!!record.primaryDeptId}
				/>
			),
		},
		{
			title: "状态",
			dataIndex: "status",
			key: "status",
			width: COLUMN_WIDTH.status,
			render: (value: string) => (
				<DictTag dictSlug="user_status" value={value} />
			),
		},
		{
			title: "操作",
			key: "actions",
			fixed: "right" as const,
			width: actionsWidth("更多"),
			elastic: true,
			render: (_: unknown, record: ClientUserListItem) => (
				<TableOperate>
					<TableOperate.More items={buildActions(record)} />
				</TableOperate>
			),
		},
	];
}
