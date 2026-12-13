/**
 * 对话面板空态：图标 + 标题 + 说明 + 推荐指令（直接发送）
 */

import { BulbOutlined, RobotOutlined } from "@ant-design/icons";
import { Button, Space, Typography, theme } from "antd";
import type { ReactNode } from "react";

export interface ChatPanelEmptyProps {
	icon?: ReactNode;
	title: string;
	hint?: string;
	suggestions: readonly string[];
	onPick: (text: string) => void;
}

export function ChatPanelEmpty(props: ChatPanelEmptyProps) {
	const { token } = theme.useToken();
	return (
		<div style={{ paddingTop: 24, textAlign: "center" }}>
			{props.icon ?? (
				<RobotOutlined
					style={{ fontSize: 28, color: token.colorTextTertiary }}
				/>
			)}
			<Typography.Title level={5} style={{ marginTop: 12, marginBottom: 4 }}>
				{props.title}
			</Typography.Title>
			{props.hint && (
				<Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
					{props.hint}
				</Typography.Paragraph>
			)}
			{props.suggestions.length > 0 && (
				<div
					style={{ maxWidth: 480, margin: "12px auto 0", textAlign: "left" }}
				>
					<Space size={6} style={{ marginBottom: 6 }}>
						<BulbOutlined style={{ color: token.colorPrimary }} />
						<Typography.Text type="secondary" style={{ fontSize: 12 }}>
							为你推荐
						</Typography.Text>
					</Space>
					<div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
						{props.suggestions.map((prompt) => (
							<Button
								key={prompt}
								type="default"
								size="small"
								block
								style={{
									textAlign: "left",
									height: "auto",
									padding: "6px 8px",
									fontSize: 12,
									whiteSpace: "normal",
								}}
								onClick={() => props.onPick(prompt)}
							>
								{prompt}
							</Button>
						))}
					</div>
				</div>
			)}
		</div>
	);
}
