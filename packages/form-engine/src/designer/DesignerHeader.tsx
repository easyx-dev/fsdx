/**
 * 设计器顶栏：标题编辑 / 校验问题 / 设备与模式切换 / JSON / 保存与发布
 *
 * 只负责顶栏这一条 56px 区域，状态与操作由控制器提供。
 */

import {
	AppstoreOutlined,
	CodeOutlined,
	DesktopOutlined,
	EditOutlined,
	ExclamationCircleOutlined,
	EyeOutlined,
	MobileOutlined,
	SettingOutlined,
	TabletOutlined,
} from "@ant-design/icons";
import {
	Button,
	Input,
	Popconfirm,
	Popover,
	Segmented,
	Space,
	Typography,
	theme,
} from "antd";
import { type ReactNode, useEffect, useState } from "react";
import type { LayoutDevice } from "../schema/layout";
import { hasBlockingIssue, type LintIssue } from "../schema/lint";

/** 顶栏标题：展示即主标题，点击/铅笔进入单行编辑（提交后由宿主落库） */
function EditableTitle({
	value,
	onRename,
}: {
	value: string;
	onRename?: (name: string) => Promise<void> | void;
}) {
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

	const commit = () => {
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
					// 宽度随文本增长（限制上限），避免短名称时出现大片空白输入框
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
				aria-label="编辑表单名称"
				onClick={() => {
					setDraft(value);
					setEditing(true);
				}}
			/>
		</span>
	);
}

const DEVICE_OPTIONS = [
	{ value: "desktop", icon: <DesktopOutlined />, label: "桌面" },
	{ value: "tablet", icon: <TabletOutlined />, label: "平板" },
	{ value: "mobile", icon: <MobileOutlined />, label: "手机" },
] as const;

export interface DesignerHeaderProps {
	/** 展示标题（宿主可覆盖 schema.title） */
	title: string;
	readOnly?: boolean;
	saving?: boolean;
	publishing?: boolean;
	/** 保存按钮文案（缺省「保存」，有发布时「保存草稿」） */
	saveLabel?: string;
	/** 存在发布回调时展示发布按钮，保存降级为次要操作 */
	hasPublish: boolean;
	headerLeading?: ReactNode;
	headerSecondary?: ReactNode;
	headerActions?: ReactNode;
	onRename?: (name: string) => Promise<void> | void;
	issues: LintIssue[];
	device: LayoutDevice;
	onDeviceChange: (device: LayoutDevice) => void;
	mode: "edit" | "preview";
	onModeChange: (mode: "edit" | "preview") => void;
	compact: boolean;
	onOpenPalette: () => void;
	onOpenPanel: () => void;
	onOpenJson: () => void;
	onSave: () => void;
	onPublish: () => void;
}

export function DesignerHeader(props: DesignerHeaderProps) {
	const { token } = theme.useToken();
	const { compact } = props;

	return (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "1fr auto 1fr",
				alignItems: "center",
				columnGap: 12,
				height: 56,
				paddingInline: 16,
				borderBottom: `1px solid ${token.colorBorderSecondary}`,
				minWidth: 0,
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					minWidth: 0,
				}}
			>
				{compact && (
					<Button
						icon={<AppstoreOutlined />}
						aria-label="组件库"
						onClick={props.onOpenPalette}
					/>
				)}
				{props.headerLeading}
				<EditableTitle
					value={props.title}
					onRename={props.readOnly ? undefined : props.onRename}
				/>
				{props.headerSecondary}
				{props.issues.length > 0 && (
					<Popover
						title={`校验发现 ${props.issues.length} 个问题`}
						content={
							<ul style={{ margin: 0, paddingLeft: 18, maxWidth: 420 }}>
								{props.issues.map((issue, index) => (
									<li key={index}>
										[{issue.severity}] {issue.path}：{issue.message}
									</li>
								))}
							</ul>
						}
					>
						<Button
							type="link"
							danger={hasBlockingIssue(props.issues)}
							icon={<ExclamationCircleOutlined />}
						>
							{compact
								? props.issues.length
								: hasBlockingIssue(props.issues)
									? "存在阻断问题"
									: "有校验提醒"}
						</Button>
					</Popover>
				)}
			</div>

			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					flexShrink: 0,
				}}
			>
				<Segmented
					value={props.device}
					onChange={(value) => props.onDeviceChange(value as LayoutDevice)}
					options={DEVICE_OPTIONS.map((option) => ({
						value: option.value,
						label: (
							<Space size={4}>
								{option.icon}
								{!compact && option.label}
							</Space>
						),
					}))}
				/>
				<Segmented
					value={props.mode}
					onChange={(value) => props.onModeChange(value as "edit" | "preview")}
					options={[
						{
							value: "edit",
							label: (
								<Space size={4}>
									<EditOutlined />
									{!compact && "设计"}
								</Space>
							),
						},
						{
							value: "preview",
							label: (
								<Space size={4}>
									<EyeOutlined />
									{!compact && "预览"}
								</Space>
							),
						},
					]}
				/>
			</div>

			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 8,
					justifyContent: "flex-end",
					minWidth: 0,
				}}
			>
				{compact && (
					<Button
						icon={<SettingOutlined />}
						aria-label="字段与设置"
						onClick={props.onOpenPanel}
					/>
				)}
				<Button
					icon={<CodeOutlined />}
					aria-label="查看原始数据"
					onClick={props.onOpenJson}
				>
					{!compact && "JSON"}
				</Button>
				<Button
					type={props.hasPublish ? "default" : "primary"}
					loading={props.saving}
					disabled={props.readOnly}
					onClick={props.onSave}
				>
					{props.saveLabel ?? (props.hasPublish ? "保存草稿" : "保存")}
				</Button>
				{props.hasPublish && (
					<Popconfirm
						title="发布后员工立即可见"
						description="发布会把当前画布固化为不可变版本，并切换线上表单。"
						okText="发布"
						cancelText="取消"
						disabled={props.readOnly}
						onConfirm={props.onPublish}
					>
						<Button
							type="primary"
							loading={props.publishing}
							disabled={props.readOnly}
						>
							发布
						</Button>
					</Popconfirm>
				)}
				{props.headerActions}
			</div>
		</div>
	);
}
