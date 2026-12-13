/**
 * 版本切换弹窗：把选中的发布版本载入为草稿（不直接改线上）
 *
 * 列表页与设计页共用。版本表只存发布版本，所以这里天然只列已发布历史；
 * 当前发布版本不可切换，其他版本切换后需在设计器确认并发布。
 */

import { message } from "@fsdx/ui-spa/antd-static";
import { Button, Modal, Tag, Typography } from "antd";
import { useEffect, useState } from "react";
import {
	listManageFormVersionsSFn,
	switchManageFormVersionSFn,
} from "#/client/sfns/form-engine-manage.functions";
import { sfnUnwrap } from "#/utils/sfn-error";

interface VersionRow {
	id: string;
	version: number;
	source: "manual" | "ai";
	aiPrompt: string | null;
	createdAt: string | Date;
}

export interface VersionSwitchModalProps {
	open: boolean;
	definitionId: string;
	definitionName: string;
	/** 当前发布版本号（0 表示未发布） */
	currentVersion: number;
	onClose: () => void;
	/** 切换完成后的回调（用于重新加载定义/列表） */
	onSwitched?: (version: number) => void;
}

export function VersionSwitchModal(props: VersionSwitchModalProps) {
	const [versions, setVersions] = useState<VersionRow[]>([]);
	const [loading, setLoading] = useState(false);
	const [switching, setSwitching] = useState<number | null>(null);

	useEffect(() => {
		if (!props.open) return;
		setLoading(true);
		void (async () => {
			const [result, err] = await sfnUnwrap(
				listManageFormVersionsSFn({ data: { id: props.definitionId } }),
				{ error: "读取发布版本失败" },
			);
			setLoading(false);
			if (!err && result) setVersions(result as VersionRow[]);
		})();
	}, [props.open, props.definitionId]);

	const switchVersion = async (version: number) => {
		setSwitching(version);
		const [, err] = await sfnUnwrap(
			switchManageFormVersionSFn({
				data: { id: props.definitionId, version },
			}),
			{ error: "版本切换失败" },
		);
		setSwitching(null);
		if (err) return;
		if (version === props.currentVersion) {
			message.success("已恢复为当前发布版本（草稿已丢弃）");
		} else {
			message.success(`已载入 v${version} 为草稿，确认后发布`);
		}
		props.onSwitched?.(version);
		props.onClose();
	};

	return (
		<Modal
			open={props.open}
			title={`版本切换 · ${props.definitionName}`}
			footer={null}
			width={640}
			onCancel={props.onClose}
			destroyOnHidden
			loading={loading}
		>
			<Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
				切换会把所选发布版本载入为草稿（不影响线上）；确认修改后点「发布」才会生成新版本。
			</Typography.Paragraph>
			{versions.length === 0 && !loading ? (
				<Typography.Text type="secondary">暂无发布版本</Typography.Text>
			) : (
				<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
					{versions.map((version) => {
						const isCurrent = version.version === props.currentVersion;
						return (
							<div
								key={version.id}
								style={{
									display: "flex",
									alignItems: "center",
									justifyContent: "space-between",
									gap: 8,
								}}
							>
								<div style={{ minWidth: 0 }}>
									<div
										style={{
											display: "flex",
											alignItems: "center",
											gap: 8,
											flexWrap: "wrap",
										}}
									>
										<Tag>v{version.version}</Tag>
										<Tag color={version.source === "ai" ? "blue" : "default"}>
											{version.source === "ai" ? "AI 生成" : "人工编辑"}
										</Tag>
										<Typography.Text type="secondary" style={{ fontSize: 12 }}>
											{new Date(version.createdAt).toLocaleString()}
										</Typography.Text>
									</div>
									{version.aiPrompt && (
										<Typography.Text
											type="secondary"
											ellipsis
											style={{ fontSize: 12, display: "block", maxWidth: 380 }}
											title={version.aiPrompt}
										>
											AI 指令：{version.aiPrompt}
										</Typography.Text>
									)}
								</div>
								<Button
									size="small"
									disabled={isCurrent || switching !== null}
									loading={switching === version.version}
									onClick={() => void switchVersion(version.version)}
								>
									{isCurrent ? "当前版本" : "切换到此版本"}
								</Button>
							</div>
						);
					})}
				</div>
			)}
		</Modal>
	);
}
