/**
 * 设计器画布：24 栅格可视化编排
 *
 * 交互模型：
 * - 点击卡片选中字段（右栏属性跟随）
 * - 拖拽仅在同一容器内排序（跨容器通过「选中子表单后从组件库添加」完成）
 * - 卡片 hover 显示复制/删除，容器额外提供「加子字段」
 * - 设备切换只改变 span 解析与画框宽度，不改 DSL
 */

import {
	CommentOutlined,
	CopyOutlined,
	DeleteOutlined,
	HolderOutlined,
	PlusOutlined,
} from "@ant-design/icons";
import {
	closestCenter,
	DndContext,
	type DragEndEvent,
	PointerSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	rectSortingStrategy,
	SortableContext,
	useSortable,
} from "@dnd-kit/sortable";
import { Button, Empty, Tag, Tooltip, Typography, theme } from "antd";
import { useMemo, useState } from "react";
import type { FormField, FormSchema } from "../schema/form.types";
import {
	GRID_COLUMNS,
	isFullWidthType,
	type LayoutDevice,
	resolveSpan,
} from "../schema/layout";
import { fieldTypeLabel } from "./designer.utils";
import { fieldIcon } from "./field-icons";

export interface DesignerCanvasProps {
	schema: FormSchema;
	/** 已选字段的 key 路径集合（Ctrl/Cmd/Shift 点击可多选） */
	selectedPaths: readonly string[];
	/** additive 为 true 表示按住修饰键追加/取消选择 */
	onSelect: (path: string, additive: boolean) => void;
	onMove: (parentPath: string, fromIndex: number, toIndex: number) => void;
	onDuplicate: (path: string) => void;
	onRemove: (path: string) => void;
	onAddChild: (parentPath: string) => void;
	/** 把字段加入 AI 对话上下文（与复制/删除按钮同组） */
	onAddToChat?: (path: string) => void;
	readOnly?: boolean;
	/** 设备预览：只影响 span 解析与画框宽度 */
	device?: LayoutDevice;
}

/** 画框宽度：桌面充满（上限 1080），平板 768，手机 390 */
export const FRAME_WIDTH: Record<LayoutDevice, string> = {
	desktop: "100%",
	tablet: "768px",
	mobile: "390px",
};

export const FRAME_MAX_WIDTH: Record<LayoutDevice, number | undefined> = {
	desktop: 1080,
	tablet: 768,
	mobile: 390,
};

/** 字段路径（父路径 + key） */
export function fieldPath(parentPath: string, key: string): string {
	return parentPath ? `${parentPath}/${key}` : key;
}

/** 父容器路径：没有父级返回 "" */
function parentPathOf(path: string): string {
	const index = path.lastIndexOf("/");
	return index < 0 ? "" : path.slice(0, index);
}

/** 单个字段卡片（或容器外壳） */
function SortableField(props: {
	field: FormField;
	path: string;
	columns: number;
	device: LayoutDevice;
	selectedPaths: readonly string[];
	readOnly?: boolean;
	onSelect: (path: string, additive: boolean) => void;
	onDuplicate: (path: string) => void;
	onRemove: (path: string) => void;
	onAddChild: (parentPath: string) => void;
	onAddToChat?: (path: string) => void;
}) {
	const { token } = theme.useToken();
	const { field, path, columns, device, selectedPaths, readOnly } = props;
	const { attributes, listeners, setNodeRef, transform, isDragging } =
		useSortable({ id: path });
	const [hovered, setHovered] = useState(false);

	const selected = selectedPaths.includes(path);
	const isContainer = field.type === "group" || field.type === "subform";
	const span = isFullWidthType(field.type)
		? GRID_COLUMNS
		: resolveSpan(field, columns, device);
	const showActions = hovered && !readOnly;

	const style: React.CSSProperties = {
		gridColumn: `span ${span}`,
		transform: transform
			? `translate3d(${transform.x}px, ${transform.y}px, 0)`
			: undefined,
		opacity: isDragging ? 0.6 : 1,
		position: "relative",
		border: `${selected ? 2 : 1}px solid ${
			selected
				? token.colorPrimary
				: hovered
					? token.colorBorder
					: token.colorBorderSecondary
		}`,
		borderRadius: token.borderRadius,
		// 选中态用中性填充而非 colorPrimaryBg：大块选中面用主色浅底过重，描边已表达选中
		background: selected ? token.colorFillQuaternary : token.colorBgContainer,
		padding: 10,
		cursor: readOnly ? "default" : "pointer",
		transition: "border-color 120ms, background 120ms",
	};

	const handleSelect = (event: React.MouseEvent) => {
		// 阻止冒泡到画布空白处（否则选中后立刻被清空）
		event.stopPropagation();
		props.onSelect(path, event.metaKey || event.ctrlKey || event.shiftKey);
	};

	if (field.type === "divider") {
		return (
			<div
				ref={setNodeRef}
				style={{ ...style, background: "transparent", padding: 4 }}
				onClick={handleSelect}
				onMouseEnter={() => setHovered(true)}
				onMouseLeave={() => setHovered(false)}
			>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: 8,
						borderTop: `1px dashed ${token.colorBorder}`,
						paddingTop: 6,
					}}
				>
					<Typography.Text type="secondary" style={{ fontSize: 12 }}>
						{field.label}
					</Typography.Text>
					{showActions && (
						<Button
							danger
							type="text"
							size="small"
							icon={<DeleteOutlined />}
							onClick={(event) => {
								event.stopPropagation();
								props.onRemove(path);
							}}
						/>
					)}
				</div>
			</div>
		);
	}

	return (
		<div
			ref={setNodeRef}
			style={style}
			onClick={handleSelect}
			onMouseEnter={() => setHovered(true)}
			onMouseLeave={() => setHovered(false)}
			{...attributes}
		>
			<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
				<Tooltip title="拖拽排序">
					<span
						{...listeners}
						style={{
							cursor: "grab",
							color: token.colorTextTertiary,
							display: "inline-flex",
						}}
					>
						<HolderOutlined />
					</span>
				</Tooltip>
				<span style={{ color: token.colorPrimary, display: "inline-flex" }}>
					{fieldIcon(field.type)}
				</span>
				<Typography.Text strong ellipsis style={{ flex: 1, minWidth: 0 }}>
					{field.label}
					{field.required && (
						<Typography.Text type="danger" style={{ marginLeft: 4 }}>
							*
						</Typography.Text>
					)}
				</Typography.Text>
				<Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>
					{fieldTypeLabel(field.type)}
				</Tag>
				{!isFullWidthType(field.type) && (
					<Tooltip title={`当前设备栅格宽度 ${span} / ${GRID_COLUMNS}`}>
						<Typography.Text type="secondary" style={{ fontSize: 11 }}>
							{span}
						</Typography.Text>
					</Tooltip>
				)}
				{isContainer && !readOnly && (
					<Tooltip title="向该容器添加字段">
						<Button
							type="text"
							size="small"
							icon={<PlusOutlined />}
							onClick={(event) => {
								event.stopPropagation();
								props.onAddChild(path);
							}}
						/>
					</Tooltip>
				)}
			</div>
			<div style={{ marginTop: 4, paddingLeft: 24 }}>
				<Typography.Text type="secondary" style={{ fontSize: 11 }} code>
					{field.key}
				</Typography.Text>
				{field.computed && (
					<Tag color="blue" style={{ marginLeft: 8, fontSize: 11 }}>
						计算
					</Tag>
				)}
			</div>

			{showActions && (
				<div
					style={{
						position: "absolute",
						top: 6,
						right: 6,
						display: "flex",
						gap: 2,
						background: token.colorBgElevated,
						border: `1px solid ${token.colorBorderSecondary}`,
					}}
				>
					{props.onAddToChat && (
						<Tooltip title="加入对话">
							<Button
								type="text"
								size="small"
								icon={<CommentOutlined />}
								aria-label="加入对话"
								onClick={(event) => {
									event.stopPropagation();
									props.onAddToChat?.(path);
								}}
							/>
						</Tooltip>
					)}
					<Tooltip title="复制">
						<Button
							type="text"
							size="small"
							icon={<CopyOutlined />}
							onClick={(event) => {
								event.stopPropagation();
								props.onDuplicate(path);
							}}
						/>
					</Tooltip>
					<Tooltip title="删除">
						<Button
							danger
							type="text"
							size="small"
							icon={<DeleteOutlined />}
							onClick={(event) => {
								event.stopPropagation();
								props.onRemove(path);
							}}
						/>
					</Tooltip>
				</div>
			)}

			{isContainer && (
				<div
					onClick={(event) => event.stopPropagation()}
					style={{
						marginTop: 8,
						borderTop: `1px solid ${token.colorBorderSecondary}`,
						paddingTop: 8,
					}}
				>
					{(field.children ?? []).length === 0 ? (
						<div
							style={{
								border: `1px dashed ${token.colorBorder}`,
								padding: "12px 8px",
								textAlign: "center",
								color: token.colorTextTertiary,
								fontSize: 12,
							}}
						>
							选中该容器后从左侧添加子字段
						</div>
					) : (
						<FieldGrid
							fields={field.children ?? []}
							parentPath={path}
							columns={columns}
							device={device}
							selectedPaths={selectedPaths}
							readOnly={readOnly}
							onSelect={props.onSelect}
							onDuplicate={props.onDuplicate}
							onRemove={props.onRemove}
							onAddChild={props.onAddChild}
							onAddToChat={props.onAddToChat}
						/>
					)}
				</div>
			)}
		</div>
	);
}

/** 一个容器的字段网格（递归用于子表单/分组） */
function FieldGrid(props: {
	fields: readonly FormField[];
	parentPath: string;
	columns: number;
	device: LayoutDevice;
	selectedPaths: readonly string[];
	readOnly?: boolean;
	onSelect: (path: string, additive: boolean) => void;
	onDuplicate: (path: string) => void;
	onRemove: (path: string) => void;
	onAddChild: (parentPath: string) => void;
	onAddToChat?: (path: string) => void;
}) {
	const paths = props.fields.map((field) =>
		fieldPath(props.parentPath, field.key),
	);
	return (
		<SortableContext items={paths} strategy={rectSortingStrategy}>
			<div
				style={{
					display: "grid",
					gridTemplateColumns: `repeat(${GRID_COLUMNS}, minmax(0, 1fr))`,
					gap: 10,
				}}
			>
				{props.fields.map((field, index) => (
					<SortableField
						key={paths[index]}
						field={field}
						path={paths[index]}
						columns={props.columns}
						device={props.device}
						selectedPaths={props.selectedPaths}
						readOnly={props.readOnly}
						onSelect={props.onSelect}
						onDuplicate={props.onDuplicate}
						onRemove={props.onRemove}
						onAddChild={props.onAddChild}
						onAddToChat={props.onAddToChat}
					/>
				))}
			</div>
		</SortableContext>
	);
}

export function DesignerCanvas(props: DesignerCanvasProps) {
	const { token } = theme.useToken();
	const device = props.device ?? "desktop";
	const columns = props.schema.layout?.columns ?? GRID_COLUMNS;
	const sensors = useSensors(
		useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
	);

	// 拖拽结束：路径 id 已含父容器，同容器内换算起止下标
	const handleDragEnd = useMemo(
		() => (event: DragEndEvent) => {
			const { active, over } = event;
			if (!over || active.id === over.id) return;
			const fromParent = parentPathOf(String(active.id));
			const toParent = parentPathOf(String(over.id));
			if (fromParent !== toParent) return;
			const list = fieldsOf(props.schema, fromParent);
			const from = list.findIndex(
				(field) => fieldPath(fromParent, field.key) === active.id,
			);
			const to = list.findIndex(
				(field) => fieldPath(fromParent, field.key) === over.id,
			);
			if (from < 0 || to < 0) return;
			props.onMove(fromParent, from, to);
		},
		[props],
	);

	return (
		<div
			style={{
				height: "100%",
				overflow: "auto",
				padding: 24,
				background: token.colorBgLayout,
			}}
			onClick={() => props.onSelect("", false)}
		>
			<div
				data-device={device}
				style={{
					width: FRAME_WIDTH[device],
					maxWidth: FRAME_MAX_WIDTH[device],
					minHeight: 420,
					margin: "0 auto",
					padding: 24,
					background: token.colorBgContainer,
					border: `1px solid ${token.colorBorderSecondary}`,
					boxShadow: token.boxShadowTertiary,
				}}
			>
				<div style={{ marginBottom: 16 }}>
					<Typography.Title level={4} style={{ marginBottom: 4 }}>
						{props.schema.title || "未命名表单"}
					</Typography.Title>
					{props.schema.description && (
						<Typography.Text type="secondary">
							{props.schema.description}
						</Typography.Text>
					)}
				</div>

				<DndContext
					sensors={sensors}
					collisionDetection={closestCenter}
					onDragEnd={handleDragEnd}
				>
					{props.schema.fields.length === 0 ? (
						<div
							style={{
								border: `1px dashed ${token.colorBorder}`,
								padding: "48px 16px",
								textAlign: "center",
							}}
						>
							<Empty
								image={Empty.PRESENTED_IMAGE_SIMPLE}
								description="从左侧选择字段类型开始搭建表单"
							/>
						</div>
					) : (
						<FieldGrid
							fields={props.schema.fields}
							parentPath=""
							columns={columns}
							device={device}
							selectedPaths={props.selectedPaths}
							readOnly={props.readOnly}
							onSelect={props.onSelect}
							onDuplicate={props.onDuplicate}
							onRemove={props.onRemove}
							onAddChild={props.onAddChild}
							onAddToChat={props.onAddToChat}
						/>
					)}
				</DndContext>
			</div>
		</div>
	);
}

/** 取指定容器内的字段列表（根路径为 ""） */
function fieldsOf(schema: FormSchema, parentPath: string): FormField[] {
	if (!parentPath) return schema.fields;
	const parts = parentPath.split("/");
	let current: readonly FormField[] = schema.fields;
	let field: FormField | undefined;
	for (const part of parts) {
		field = current.find((item) => item.key === part);
		if (!field) return [];
		current = field.children ?? [];
	}
	return [...current];
}
