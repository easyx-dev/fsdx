/**
 * 组件面板：搜索 + 分组折叠 + 点击追加到当前容器
 *
 * 排序由画布拖拽负责；面板只做「加字段」入口，保证点击行为可预期。
 */
import { SearchOutlined } from "@ant-design/icons";
import { Button, Collapse, Empty, Input, Tag, Typography, theme } from "antd";
import { useMemo, useState } from "react";
import type { FieldType } from "../schema/form.constants";
import { fieldTypeLabel, paletteGroups } from "./designer.utils";
import { fieldIcon } from "./field-icons";

export interface FieldPaletteProps {
	onAdd: (type: FieldType) => void;
	/** 当前追加目标（根级还是某个子表单内） */
	targetLabel?: string;
	disabled?: boolean;
}

export function FieldPalette(props: FieldPaletteProps) {
	const { token } = theme.useToken();
	const [keyword, setKeyword] = useState("");
	const groups = paletteGroups();
	const text = keyword.trim().toLowerCase();

	const filteredGroups = useMemo(() => {
		if (!text) return groups;
		return groups
			.map((group) => ({
				...group,
				types: group.types.filter(
					(type) =>
						fieldTypeLabel(type).toLowerCase().includes(text) ||
						type.toLowerCase().includes(text),
				),
			}))
			.filter((group) => group.types.length > 0);
	}, [groups, text]);

	const renderTypes = (types: FieldType[]) => (
		<div
			style={{
				display: "grid",
				gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
				gap: 8,
			}}
		>
			{types.map((type) => (
				<Button
					key={type}
					size="small"
					icon={fieldIcon(type)}
					disabled={props.disabled}
					onClick={() => props.onAdd(type)}
					style={{
						justifyContent: "flex-start",
						height: 34,
						background: token.colorFillQuaternary,
						borderColor: "transparent",
					}}
				>
					{fieldTypeLabel(type)}
				</Button>
			))}
		</div>
	);

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
			<div>
				<Typography.Text type="secondary" style={{ fontSize: 12 }}>
					添加到
				</Typography.Text>
				<Tag style={{ marginLeft: 8 }}>{props.targetLabel ?? "表单根级"}</Tag>
			</div>
			<Input
				allowClear
				size="small"
				prefix={<SearchOutlined />}
				placeholder="搜索组件"
				value={keyword}
				onChange={(event) => setKeyword(event.target.value)}
			/>
			{filteredGroups.length === 0 ? (
				<Empty
					image={Empty.PRESENTED_IMAGE_SIMPLE}
					description="无匹配组件，试试其他关键词"
				/>
			) : text ? (
				<div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
					{filteredGroups.map((group) => (
						<div key={group.label}>
							<Typography.Text type="secondary" style={{ fontSize: 12 }}>
								{group.label}
							</Typography.Text>
							<div style={{ marginTop: 6 }}>{renderTypes(group.types)}</div>
						</div>
					))}
				</div>
			) : (
				<Collapse
					ghost
					size="small"
					defaultActiveKey={groups.map((group) => group.label)}
					items={groups.map((group) => ({
						key: group.label,
						label: group.label,
						children: renderTypes(group.types),
					}))}
				/>
			)}
		</div>
	);
}
