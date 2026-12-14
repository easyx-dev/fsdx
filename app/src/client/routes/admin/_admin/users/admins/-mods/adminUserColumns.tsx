/**
 * 管理员表格列定义
 * 头像列放最前（ImageCell）；状态列跟随字典（DictTag）；时间列统一到分钟
 * 宽度：各列取档位；用户名 / 邮箱 属内容可控的短文本，操作列作弹性列吸收大屏余宽
 *
 * 列宽例外：补齐创建 / 更新时间后合计 1455，略超全宽预算 1439（差 16），
 * 按「宁可窄屏滚动，也不牺牲大屏信息完整度」显式允许横向滚动——页面以 `budget={null}`
 * 关闭列宽校验，实算宽由 `_admin/__tests__/column-budget.test.ts` 登记守门（见 AGENTS「列宽预算」例外）。
 */
import { KeyOutlined } from "@ant-design/icons";
import {
	actionsWidth,
	COLUMN_WIDTH,
	ImageCell,
	TableOperate,
	withDisabledReason,
} from "@fsdx/ui-spa/table";
import { Button } from "antd";
import { DictTag, RoleCell } from "#/client/components/admin";
import type { AdminUserListItem } from "#/services/admin-user/admin-user.server";
import type { SortProps } from "#/utils/use-list-query";

interface AdminUserColumnsOptions {
	/** 列排序属性生成器（来自 useListQuery.sortProps） */
	sortProps: (field: string) => SortProps;
	/** 打开编辑弹窗 */
	onEdit: (record: AdminUserListItem) => void;
	/** 打开重置密码弹窗 */
	onResetPwd: (record: AdminUserListItem) => void;
	/** 删除 */
	onDelete: (record: AdminUserListItem) => Promise<void>;
	/** 权限开关：无权限的操作置灰并提示（服务端 guard 仍为唯一权威） */
	permissions: {
		edit: boolean;
		delete: boolean;
	};
}

const NO_EDIT_PERMISSION = "无「编辑管理员」权限";
const NO_DELETE_PERMISSION = "无「删除管理员」权限";

export function adminUserColumns(options: AdminUserColumnsOptions) {
	const { permissions } = options;
	return [
		{
			// 头像列放最前（无序号 / ID / 展开 / 选择列），固定正方形等比缩放
			title: "头像",
			key: "avatar",
			width: COLUMN_WIDTH.avatar,
			render: (_: unknown, record: AdminUserListItem) => (
				<ImageCell src={record.avatar ?? null} />
			),
		},
		{
			title: "用户名",
			dataIndex: "username",
			key: "username",
			width: COLUMN_WIDTH.shortText,
			...options.sortProps("username"),
			ellipsis: true,
		},
		{
			title: "邮箱",
			dataIndex: "email",
			key: "email",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			...options.sortProps("email"),
		},
		{
			title: "角色",
			dataIndex: "roleNames",
			key: "roleNames",
			width: COLUMN_WIDTH.tag,
			render: (_: unknown, record: AdminUserListItem) => (
				<RoleCell roleNames={record.roleNames} isRoot={record.isRoot} />
			),
		},
		{
			title: "状态",
			dataIndex: "status",
			key: "status",
			width: COLUMN_WIDTH.status,
			...options.sortProps("status"),
			render: (value: string) => (
				<DictTag dictSlug="user_status" value={value} />
			),
		},
		{
			title: "最后登录",
			dataIndex: "lastLoginAt",
			key: "lastLoginAt",
			width: COLUMN_WIDTH.time,
			...options.sortProps("lastLoginAt"),
			valueType: "dateTimeMinute",
			emptyText: "—",
		},
		{
			title: "创建时间",
			dataIndex: "createdAt",
			key: "createdAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute",
			...options.sortProps("createdAt"),
		},
		{
			title: "更新时间",
			dataIndex: "updatedAt",
			key: "updatedAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute",
			...options.sortProps("updatedAt"),
		},
		{
			title: "操作",
			key: "actions",
			fixed: "right" as const,
			// 弹性列：宽度为出现横向滚动时的按钮所需宽，大屏余宽归它
			width: actionsWidth("编辑", "重置密码", "删除"),
			elastic: true,
			render: (_: unknown, record: AdminUserListItem) => (
				<TableOperate>
					<TableOperate.Edit
						onClick={() => options.onEdit(record)}
						disabled={!permissions.edit}
						disabledReason={NO_EDIT_PERMISSION}
					/>
					<TableOperate.Custom>
						{withDisabledReason(
							<Button
								type="link"
								size="small"
								icon={<KeyOutlined />}
								disabled={!permissions.edit}
								onClick={() => options.onResetPwd(record)}
							>
								重置密码
							</Button>,
							!permissions.edit,
							NO_EDIT_PERMISSION,
						)}
					</TableOperate.Custom>
					<TableOperate.Delete
						recordName="此管理员"
						// root 管理员受业务规则保护，同样置灰并说明原因
						disabled={record.isRoot || !permissions.delete}
						disabledReason={
							record.isRoot ? "超级管理员不可删除" : NO_DELETE_PERMISSION
						}
						onConfirm={() => options.onDelete(record)}
					/>
				</TableOperate>
			),
		},
	];
}
