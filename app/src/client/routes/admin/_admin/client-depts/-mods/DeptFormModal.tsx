/**
 * 部门创建 / 编辑弹窗：编码 + 名称 + 负责人 + 说明
 *
 * 负责人用防抖搜索下拉，下拉打开时先取一页默认数据（否则点开即「暂无数据」）；
 * 编辑时把当前负责人以 `leaderName` 回填为初始选项，避免未搜索前下拉框显示裸 uuid。
 */
import type { FormInstance } from "antd";
import { Form, Input, Select } from "antd";
import { useMemo } from "react";
import { AdminFormModal, FORM_MODAL_WIDTH } from "#/client/components/admin";
import { useUserSearch } from "./use-user-search";

/** 表单 <form id>：弹窗底部按钮据此触发提交 */
const FORM_ID = "client-dept-form";

/** 部门表单值 */
export interface DeptFormValues {
	code: string;
	name: string;
	leaderUserId?: string | null;
	description?: string;
}

interface DeptFormModalProps {
	open: boolean;
	/** 仅需 id 与当前负责人，数据由树节点提供 */
	editing: { id: string; leaderUserId: string | null } | null;
	/** 编辑时已解析的负责人用户名（新建 / 无负责人时为 null） */
	leaderName: string | null;
	/** 所属组织名称，仅用于弹窗副标题说明 */
	orgName: string;
	form: FormInstance;
	onCancel: () => void;
	submitting?: boolean;
	onSubmit: (values: DeptFormValues) => void;
}

export function DeptFormModal({
	open,
	editing,
	leaderName,
	orgName,
	form,
	onCancel,
	submitting,
	onSubmit,
}: DeptFormModalProps) {
	const { options, loading, search, loadInitial } = useUserSearch();

	const leaderOptions = useMemo(() => {
		const searched = options.map((item) => ({
			label: `${item.username}（${item.email}）`,
			value: item.id,
		}));
		if (!editing?.leaderUserId) return searched;
		// 当前负责人不在搜索结果里时补一条，保证编辑回填可读
		if (searched.some((item) => item.value === editing.leaderUserId)) {
			return searched;
		}
		return [
			{
				label: leaderName ?? editing.leaderUserId,
				value: editing.leaderUserId,
			},
			...searched,
		];
	}, [options, editing?.leaderUserId, leaderName]);

	return (
		<AdminFormModal
			entityName="部门"
			id={editing?.id}
			open={open}
			onClose={onCancel}
			formId={FORM_ID}
			submitting={submitting}
			width={FORM_MODAL_WIDTH.base}
		>
			<Form<DeptFormValues>
				id={FORM_ID}
				form={form}
				layout="vertical"
				onFinish={onSubmit}
			>
				<Form.Item
					name="code"
					label="编码"
					extra={`组织内唯一 · 所属组织：${orgName}`}
					rules={[
						{ required: true, message: "请输入部门编码" },
						{
							pattern: /^[A-Za-z0-9_-]+$/,
							message: "仅支持字母、数字、连字符与下划线",
						},
					]}
				>
					<Input placeholder="如 RD" maxLength={50} />
				</Form.Item>
				<Form.Item
					name="name"
					label="名称"
					rules={[{ required: true, message: "请输入部门名称" }]}
				>
					<Input placeholder="如 研发部" maxLength={50} />
				</Form.Item>
				<Form.Item name="leaderUserId" label="负责人">
					<Select
						allowClear
						showSearch
						placeholder="搜索用户名或邮箱"
						filterOption={false}
						loading={loading}
						onSearch={search}
						onOpenChange={(open) => {
							if (open) loadInitial();
						}}
						options={leaderOptions}
					/>
				</Form.Item>
				<Form.Item name="description" label="说明">
					<Input.TextArea rows={2} placeholder="部门说明（可选）" />
				</Form.Item>
			</Form>
		</AdminFormModal>
	);
}
