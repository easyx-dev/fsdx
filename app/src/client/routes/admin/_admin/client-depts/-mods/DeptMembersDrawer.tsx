/**
 * 部门成员抽屉：查看该部门成员并做归属调整（加入 / 移出 / 设为主部门）
 *
 * 抽屉内表格显式给定 `scroll.y`（弹层内无法继承页面骨架的表体高度），分页由本组件自管。
 */
import { UserAddOutlined } from "@ant-design/icons";
import { message } from "@fsdx/ui-spa/antd-static";
import { ProTable } from "@fsdx/ui-spa/table";
import { Button, Drawer } from "antd";
import { useCallback, useEffect, useState } from "react";
import type { ClientOrgTreeNode } from "#/services/client-dept/client-dept.server";
import type { ClientUserListItem } from "#/services/client-user/client-user.server";
import type { PaginatedResult } from "#/types/query";
import { sfnUnwrap } from "#/utils/sfn-error";
import { AddMembersModal } from "./AddMembersModal";
import {
	assignMembersSFn,
	getMemberListSFn,
	removeMembersSFn,
	setPrimaryDeptSFn,
} from "./client-depts.functions";
import { deptMemberColumns } from "./deptMemberColumns";

/** 抽屉内表格高度（弹层内不回落到页面骨架测量值） */
const DRAWER_TABLE_SCROLL_Y = 420;
const PAGE_SIZE = 20;

interface DeptMembersDrawerProps {
	open: boolean;
	/** 目标部门；关闭时可为 null */
	dept: ClientOrgTreeNode | null;
	/** 归属调整权限 */
	canEdit: boolean;
	onClose: () => void;
	/** 成员变动后回调（刷新树上的成员数） */
	onChanged: () => void;
}

const EMPTY_RESULT: PaginatedResult<ClientUserListItem> = {
	records: [],
	total: 0,
	page: 1,
	pageSize: PAGE_SIZE,
};

export function DeptMembersDrawer({
	open,
	dept,
	canEdit,
	onClose,
	onChanged,
}: DeptMembersDrawerProps) {
	const [data, setData] =
		useState<PaginatedResult<ClientUserListItem>>(EMPTY_RESULT);
	const [loading, setLoading] = useState(false);
	const [page, setPage] = useState(1);
	const [addOpen, setAddOpen] = useState(false);

	const load = useCallback(
		async (targetPage: number) => {
			if (!dept) return;
			setLoading(true);
			const [result] = await sfnUnwrap(
				getMemberListSFn({
					data: {
						deptId: dept.id,
						includeSubDepts: false,
						page: targetPage,
						pageSize: PAGE_SIZE,
					},
				}),
				{ error: "加载部门成员失败" },
			);
			setLoading(false);
			if (!result) return;
			setData(result);
			setPage(result.page);
		},
		[dept],
	);

	// 打开（或换部门）时回到第一页重新加载
	useEffect(() => {
		if (!open || !dept) return;
		setPage(1);
		void load(1);
	}, [open, dept, load]);

	const handleAddMembers = async (userIds: string[]) => {
		if (!dept) return;
		const [result, err] = await sfnUnwrap(
			assignMembersSFn({ data: { deptId: dept.id, userIds } }),
			{ error: "加入部门失败" },
		);
		if (err) return;
		message.success(`已加入 ${result?.added ?? 0} 位成员`);
		setAddOpen(false);
		await load(page);
		onChanged();
	};

	const handleRemove = async (record: ClientUserListItem) => {
		if (!dept) return;
		const [result, err] = await sfnUnwrap(
			removeMembersSFn({ data: { deptId: dept.id, userIds: [record.id] } }),
			{ error: "移出部门失败" },
		);
		if (err) return;
		message.success(
			(result?.promoted ?? 0) > 0
				? "已移出部门，主部门已自动变更为其余部门之一"
				: "已移出部门",
		);
		await load(page);
		onChanged();
	};

	const handleSetPrimary = async (record: ClientUserListItem) => {
		if (!dept) return;
		const [, err] = await sfnUnwrap(
			setPrimaryDeptSFn({ data: { userId: record.id, deptId: dept.id } }),
			{ error: "切换主部门失败" },
		);
		if (err) return;
		message.success("主部门已切换");
		await load(page);
	};

	const columns = deptMemberColumns({
		deptId: dept?.id ?? null,
		onSetPrimary: handleSetPrimary,
		onRemove: handleRemove,
		permissions: { edit: canEdit },
	});

	return (
		<Drawer
			open={open}
			onClose={onClose}
			width={900}
			title={`部门成员 — ${dept?.name ?? ""}`}
			extra={
				<Button
					type="primary"
					icon={<UserAddOutlined />}
					disabled={!canEdit || !dept}
					onClick={() => setAddOpen(true)}
				>
					添加成员
				</Button>
			}
		>
			<ProTable
				dataSource={data.records}
				columns={columns}
				rowKey="id"
				loading={loading}
				locale={{ emptyText: "该部门暂无成员" }}
				scroll={{ y: DRAWER_TABLE_SCROLL_Y }}
				pagination={{
					current: page,
					pageSize: PAGE_SIZE,
					total: data.total,
					showSizeChanger: false,
					onChange: (nextPage) => void load(nextPage),
				}}
			/>

			<AddMembersModal
				open={addOpen}
				deptName={dept?.name ?? ""}
				submitting={false}
				onCancel={() => setAddOpen(false)}
				onSubmit={handleAddMembers}
			/>
		</Drawer>
	);
}
