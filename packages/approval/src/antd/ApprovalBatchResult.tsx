/**
 * 批量处理结果：一条汇总 + 失败项逐条说明
 *
 * 批量是「逐条独立事务」，因此结果天然可能部分失败（已被他人处理、缺必填意见等）；
 * 这里把「成功几条 / 失败几条 / 每条为什么失败」讲清楚，避免用户只看到一句「批量失败」。
 */

import { Alert, Space, Typography } from "antd";

/** 单条批量结果 */
export interface ApprovalBatchResultItem {
	taskId: string;
	ok: boolean;
	/** 失败原因（直接可读） */
	error?: string;
}

export interface ApprovalBatchResultProps {
	results: readonly ApprovalBatchResultItem[];
	/** taskId → 展示名（单据标题等），缺省回退 taskId */
	labels?: Readonly<Record<string, string>>;
}

export function ApprovalBatchResult({
	results,
	labels,
}: ApprovalBatchResultProps) {
	const failed = results.filter((item) => !item.ok);
	const succeeded = results.length - failed.length;

	if (results.length === 0) {
		return <Alert type="info" showIcon message="没有可处理的任务" />;
	}

	if (failed.length === 0) {
		return <Alert type="success" showIcon message={`已处理 ${succeeded} 条`} />;
	}

	return (
		<Space direction="vertical" size={8} className="w-full">
			<Alert
				type="warning"
				showIcon
				message={`已处理 ${succeeded} 条，${failed.length} 条失败`}
			/>
			<ul className="m-0 pl-4">
				{failed.map((item, index) => (
					// 同一任务理论上只出现一次，兜底用下标保证 key 不碰撞
					<li key={`${item.taskId}-${index}`}>
						<Typography.Text>
							{labels?.[item.taskId] ?? item.taskId}
						</Typography.Text>
						<Typography.Text type="secondary">
							：{item.error ?? "处理失败"}
						</Typography.Text>
					</li>
				))}
			</ul>
		</Space>
	);
}
