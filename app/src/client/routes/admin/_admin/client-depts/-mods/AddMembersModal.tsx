/**
 * 添加成员弹窗：按用户名 / 邮箱搜索后多选，一次性把选中用户加入当前部门
 *
 * 下拉打开时先取一页默认数据，不输入关键词也能看到候选用户。
 */
import { Form, Select } from "antd";
import { useEffect, useMemo, useState } from "react";
import { AdminFormModal, FORM_MODAL_WIDTH } from "#/client/components/admin";
import type { UserSearchOption } from "./use-user-search";
import { useUserSearch } from "./use-user-search";

interface AddMembersModalProps {
	open: boolean;
	/** 目标部门名称（弹窗副标题） */
	deptName: string;
	submitting: boolean;
	onCancel: () => void;
	/** 提交选中用户 id 列表 */
	onSubmit: (userIds: string[]) => Promise<void>;
}

export function AddMembersModal({
	open,
	deptName,
	submitting,
	onCancel,
	onSubmit,
}: AddMembersModalProps) {
	const [form] = Form.useForm<{ userIds: string[] }>();
	const { options, loading, search, loadInitial } = useUserSearch();
	/** 已选用户保留在选项中，避免搜索词变化后标签消失 */
	const [selected, setSelected] = useState<UserSearchOption[]>([]);

	const selectOptions = useMemo(() => {
		const map = new Map<string, UserSearchOption>();
		for (const item of [...selected, ...options]) map.set(item.id, item);
		return [...map.values()].map((item) => ({
			label: `${item.username}（${item.email}）`,
			value: item.id,
		}));
	}, [options, selected]);

	// 关闭时重置：提交失败时不吞掉用户已选的人
	useEffect(() => {
		if (open) return;
		form.resetFields();
		setSelected([]);
	}, [open, form]);

	const handleSubmit = async () => {
		const values = await form.validateFields();
		await onSubmit(values.userIds ?? []);
	};

	return (
		<AdminFormModal
			title={`添加成员 — ${deptName}`}
			open={open}
			onClose={onCancel}
			onOk={handleSubmit}
			okText="加入部门"
			submitting={submitting}
			width={FORM_MODAL_WIDTH.base}
		>
			<Form form={form} layout="vertical">
				<Form.Item
					name="userIds"
					label="选择用户"
					extra="已归属其他组织的用户会被拒绝"
					rules={[{ required: true, message: "请选择至少一位用户" }]}
				>
					<Select
						mode="multiple"
						showSearch
						placeholder="搜索用户名或邮箱"
						filterOption={false}
						loading={loading}
						onSearch={search}
						onOpenChange={(open) => {
							if (open) loadInitial();
						}}
						onChange={(userIds: string[]) =>
							setSelected((prev) => {
								const pool = new Map(
									[...prev, ...options].map((item) => [item.id, item]),
								);
								return userIds
									.map((id) => pool.get(id))
									.filter((item): item is UserSearchOption => !!item);
							})
						}
						options={selectOptions}
					/>
				</Form.Item>
			</Form>
		</AdminFormModal>
	);
}
