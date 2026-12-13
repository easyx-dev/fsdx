/**
 * 转交 / 加签的目标人选择弹窗
 *
 * 用户搜索走引用源（`source: "user"`），与表单引用字段同一套口径；
 * 选中结果与提交动作由路由页持有。
 */

import { Form, Modal, Select } from "antd";
import { searchPortalReferenceOptionsSFn } from "#/client/sfns/form-engine-portal.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

/** 目标人选择弹窗的用途 */
export type ApprovalTargetMode = "transfer" | "addSign";

export interface ApprovalTargetModalProps {
	/** 为空表示关闭弹窗 */
	mode: ApprovalTargetMode | null;
	userId: string | null;
	options: Array<{ value: string; label: string }>;
	onUserIdChange: (userId: string | null) => void;
	onOptionsChange: (options: Array<{ value: string; label: string }>) => void;
	onCancel: () => void;
	onSubmit: () => void;
}

export function ApprovalTargetModal({
	mode,
	userId,
	options,
	onUserIdChange,
	onOptionsChange,
	onCancel,
	onSubmit,
}: ApprovalTargetModalProps) {
	return (
		<Modal
			open={mode !== null}
			title={mode === "transfer" ? "转交任务" : "加签"}
			onCancel={onCancel}
			onOk={onSubmit}
			okButtonProps={{ disabled: !userId }}
			destroyOnHidden
		>
			<Form layout="vertical">
				<Form.Item label="选择用户" required>
					<Select
						showSearch
						filterOption={false}
						value={userId}
						options={options}
						placeholder="搜索用户名"
						onSearch={async (keyword) => {
							const [result] = await sfnUnwrap(
								searchPortalReferenceOptionsSFn({
									data: { source: "user", keyword, page: 1, pageSize: 20 },
								}),
								{ error: "搜索用户失败", silent: true },
							);
							onOptionsChange(
								(result ?? []).map((option) => ({
									value: option.refId,
									label: option.label,
								})),
							);
						}}
						onChange={onUserIdChange}
					/>
				</Form.Item>
			</Form>
		</Modal>
	);
}
