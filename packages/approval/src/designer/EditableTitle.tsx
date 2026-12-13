/**
 * 顶栏可编辑标题：展示即主标题，点击/铅笔进入单行编辑
 *
 * 与表单设计器同一交互：提交后由宿主落库，失焦或回车确认。
 */

import { EditOutlined } from "@ant-design/icons";
import { Button, Input, Typography } from "antd";
import { useEffect, useState } from "react";

export interface EditableTitleProps {
	value: string;
	onRename?: (name: string) => Promise<void> | void;
}

export function EditableTitle({ value, onRename }: EditableTitleProps) {
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState(value);

	useEffect(() => {
		setDraft(value);
	}, [value]);

	if (!onRename) {
		return (
			<Typography.Text strong ellipsis style={{ fontSize: 16, maxWidth: 360 }}>
				{value}
			</Typography.Text>
		);
	}

	const commit = (): void => {
		const next = draft.trim();
		setEditing(false);
		if (!next || next === value) {
			setDraft(value);
			return;
		}
		void onRename(next);
	};

	if (editing) {
		return (
			<Input
				autoFocus
				size="small"
				maxLength={100}
				value={draft}
				onChange={(event) => setDraft(event.target.value)}
				onPressEnter={commit}
				onBlur={commit}
				style={{
					width: Math.min(360, Math.max(140, draft.length * 16 + 48)),
					height: 32,
					fontSize: 16,
					fontWeight: 600,
				}}
			/>
		);
	}

	return (
		<span style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
			<Typography.Text
				strong
				ellipsis
				style={{ fontSize: 16, maxWidth: 360, cursor: "text" }}
				onClick={() => {
					setDraft(value);
					setEditing(true);
				}}
			>
				{value}
			</Typography.Text>
			<Button
				type="text"
				size="small"
				icon={<EditOutlined />}
				aria-label="编辑流程名称"
				onClick={() => {
					setDraft(value);
					setEditing(true);
				}}
			/>
		</span>
	);
}
