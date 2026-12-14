/**
 * 客户端用户表格列定义
 * 头像列放最前（ImageCell）；状态列跟随字典（DictTag）、邮箱验证走 StatusTag；时间列统一到分钟。
 *
 * 状态 / 邮箱验证 / 角色三处筛选落在页头筛选段（与关键词搜索并排），不设列头漏斗；
 * 组织与部门由左栏架构树承担，同样不设筛选。
 * 可排序列对应服务层 `getClientUserList` 的排序白名单（组织 / 部门需 join 排序，不支持）。
 *
 * 本表字段一律上列、不用行展开：全列合计 1915 超出双栏右栏预算
 * （`splitPanelBudget(280)` = 1137），按既定取舍「宁可窄屏滚动，也不牺牲大屏信息完整度」
 * 显式允许横向滚动——页面以 `budget={null}` 关闭列宽校验，实算宽由
 * `_admin/__tests__/column-budget.test.ts` 登记守门（见 AGENTS「列宽预算」例外）。
 */
import { KeyOutlined } from "@ant-design/icons";
import {
	actionsWidth,
	COLUMN_WIDTH,
	ImageCell,
	StatusTag,
	type StatusTagOption,
	TableOperate,
	withDisabledReason,
} from "@fsdx/ui-spa/table";

import { Button } from "antd";
import { DeptCell, DictTag, RoleCell } from "#/client/components/admin";
import type { ClientUserListItem } from "#/services/client-user/client-user.server";
import type { SortProps } from "#/utils/use-list-query";

/**
 * 邮箱验证的两种取值、文案与色调：列内标签（StatusTag）与页头筛选共用同一来源，
 * 避免「已验证 / 未验证」两处各写一遍
 */
export const EMAIL_VERIFIED_OPTIONS = [
	{ value: true, label: "已验证", tone: "success" },
	{ value: false, label: "未验证", tone: "neutral" },
] as const satisfies readonly {
	value: boolean;
	label: string;
	tone: StatusTagOption["tone"];
}[];

/** StatusTag 取值表：按字符串键查找（见 StatusTag 契约） */
const EMAIL_VERIFIED_TAG_OPTIONS: Record<string, StatusTagOption> =
	Object.fromEntries(
		EMAIL_VERIFIED_OPTIONS.map(({ value, label, tone }) => [
			String(value),
			{ label, tone },
		]),
	);

export interface ClientUserColumnsOptions {
	/** 列排序属性生成器（来自 useListQuery.sortProps） */
	sortProps: (field: string) => SortProps;
	/** 打开编辑弹窗 */
	onEdit: (record: ClientUserListItem) => void;
	/** 打开重置密码弹窗 */
	onResetPwd: (record: ClientUserListItem) => void;
	/** 删除 */
	onDelete: (record: ClientUserListItem) => Promise<void>;
	/** 权限开关：无权限的操作置灰并提示（服务端 guard 仍为唯一权威） */
	permissions: {
		edit: boolean;
		delete: boolean;
	};
}

const NO_EDIT_PERMISSION = "无「编辑客户端用户」权限";
const NO_DELETE_PERMISSION = "无「删除客户端用户」权限";

/** 列表内展示的字段（组织由主部门推导，故无冗余列） */
export function clientUserColumns(options: ClientUserColumnsOptions) {
	const { permissions } = options;
	return [
		{
			// 头像列放最前（无序号 / ID / 展开 / 选择列），固定正方形等比缩放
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
			...options.sortProps("username"),
			ellipsis: true,
		},
		{
			title: "邮箱",
			dataIndex: "email",
			key: "email",
			width: COLUMN_WIDTH.shortText,
			...options.sortProps("email"),
			ellipsis: true,
		},
		{
			title: "组织",
			dataIndex: "orgName",
			key: "org",
			width: COLUMN_WIDTH.shortText,
			ellipsis: true,
			render: (value: string | null) => value ?? "—",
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
			title: "角色",
			dataIndex: "roleNames",
			key: "roleNames",
			width: COLUMN_WIDTH.tag,
			render: (_: unknown, record: ClientUserListItem) => (
				<RoleCell roleNames={record.roleNames} />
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
			title: "邮箱验证",
			dataIndex: "emailVerified",
			key: "emailVerified",
			width: COLUMN_WIDTH.status,
			render: (value: boolean) => (
				<StatusTag value={value} options={EMAIL_VERIFIED_TAG_OPTIONS} />
			),
		},
		{
			title: "最后登录",
			dataIndex: "lastLoginAt",
			key: "lastLoginAt",
			width: COLUMN_WIDTH.time,
			valueType: "dateTimeMinute",
			emptyText: "—",
			...options.sortProps("lastLoginAt"),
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
			render: (_: unknown, record: ClientUserListItem) => (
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
						recordName="此用户"
						disabled={!permissions.delete}
						disabledReason={NO_DELETE_PERMISSION}
						onConfirm={() => options.onDelete(record)}
					/>
				</TableOperate>
			),
		},
	];
}
