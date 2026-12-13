/**
 * 历史会话列表：当前会话高亮，项内删除（由历史入口的浮层承载）
 */

import { DeleteOutlined } from "@ant-design/icons";
import { Button, Popconfirm, Typography, theme } from "antd";
import dayjs from "dayjs";
import type { AiChatSessionSummary } from "../types";

export interface ChatPanelSessionListProps {
	sessions: readonly AiChatSessionSummary[];
	currentSessionId: string | null;
	loading: boolean;
	onPick: (sessionId: string) => void;
	onDelete: (sessionId: string) => void;
}

export function ChatPanelSessionList(props: ChatPanelSessionListProps) {
	const { token } = theme.useToken();

	if (props.sessions.length === 0) {
		return (
			<Typography.Text type="secondary" style={{ fontSize: 12 }}>
				{props.loading ? "加载中…" : "暂无历史会话"}
			</Typography.Text>
		);
	}

	return (
		<div
			style={{
				width: 280,
				maxHeight: 340,
				overflowY: "auto",
				display: "flex",
				flexDirection: "column",
				gap: 2,
			}}
		>
			{props.sessions.map((session) => {
				const active = session.id === props.currentSessionId;
				return (
					<div
						key={session.id}
						style={{
							display: "flex",
							alignItems: "center",
							gap: 4,
							padding: "4px 6px",
							background: active ? token.colorFillSecondary : undefined,
						}}
					>
						<button
							type="button"
							onClick={() => props.onPick(session.id)}
							style={{
								flex: 1,
								minWidth: 0,
								textAlign: "left",
								border: 0,
								background: "transparent",
								cursor: "pointer",
								padding: 0,
								color: active ? token.colorPrimary : token.colorText,
							}}
						>
							<div
								style={{
									fontSize: 12,
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap",
								}}
							>
								{session.title || "未命名会话"}
							</div>
							<div style={{ fontSize: 11, color: token.colorTextTertiary }}>
								{dayjs(session.updatedAt).format("MM-DD HH:mm")}
							</div>
						</button>
						<Popconfirm
							title="删除这个会话？"
							onConfirm={() => props.onDelete(session.id)}
						>
							<Button
								type="text"
								size="small"
								icon={<DeleteOutlined />}
								aria-label={`删除会话 ${session.title ?? ""}`}
							/>
						</Popconfirm>
					</div>
				);
			})}
		</div>
	);
}
