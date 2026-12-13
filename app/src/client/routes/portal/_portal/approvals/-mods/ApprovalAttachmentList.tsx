/**
 * 审批处理条的附件区：本次处理的附件标签 + 添加入口
 *
 * 上传动作由路由页负责（统一走 uploadApprovalAttachmentSFn 与错误提示），
 * 这里只渲染已选附件并向上抛「添加 / 移除」意图。
 */

import { Button, Space, Tag, Upload } from "antd";

export interface ApprovalAttachmentListProps {
	/** 已选文件 id（附件按顺序编号展示） */
	attachmentIds: readonly string[];
	maxCount: number;
	onPick: (file: File) => void;
	onRemove: (fileId: string) => void;
}

export function ApprovalAttachmentList({
	attachmentIds,
	maxCount,
	onPick,
	onRemove,
}: ApprovalAttachmentListProps) {
	return (
		<Space direction="vertical" size={6} className="w-full">
			{attachmentIds.length > 0 ? (
				<Space size={6} wrap>
					{attachmentIds.map((id, index) => (
						<Tag key={id} closable onClose={() => onRemove(id)}>
							附件 {index + 1}
						</Tag>
					))}
				</Space>
			) : null}
			<Upload
				beforeUpload={(file) => {
					onPick(file);
					return false;
				}}
				showUploadList={false}
			>
				<Button size="small" disabled={attachmentIds.length >= maxCount}>
					添加附件
				</Button>
			</Upload>
		</Space>
	);
}
