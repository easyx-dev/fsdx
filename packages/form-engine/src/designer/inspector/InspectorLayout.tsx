/**
 * 右栏 inspector 的布局原语：标签 / 说明 / 分组节奏
 *
 * 三个面板共用同一套规则——标签 12px 次要色、控件单列全宽（380px 窄栏里固定宽度必然换行）、
 * 说明写业务口径而不是复述控件，避免每个配置项各写一套内联样式。
 */

import type { CollapseProps } from "antd";
import { Collapse, Empty, Switch, Typography, theme } from "antd";
import type { ReactNode } from "react";

export interface SettingRowProps {
	label: ReactNode;
	/** 说明：解释生效口径或副作用，不复述控件本身 */
	hint?: ReactNode;
	/** stack：标签在上、控件占满整行；inline：标签在左、控件在右（开关类） */
	variant?: "stack" | "inline";
	/** 标签行右侧的附加元素（计数、复位等只读信息） */
	extra?: ReactNode;
	children: ReactNode;
}

/** 标签 + 控件 + 说明的纵向单元 */
export function SettingRow(props: SettingRowProps) {
	const { token } = theme.useToken();
	const label = (
		<Typography.Text style={{ fontSize: 12, color: token.colorTextSecondary }}>
			{props.label}
		</Typography.Text>
	);
	const hint = props.hint ? (
		<Typography.Text style={{ fontSize: 12, color: token.colorTextTertiary }}>
			{props.hint}
		</Typography.Text>
	) : null;

	if (props.variant === "inline") {
		return (
			<div style={{ marginBottom: 8 }}>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						gap: 12,
					}}
				>
					{label}
					{props.children}
				</div>
				{hint ? <div style={{ marginTop: 2 }}>{hint}</div> : null}
			</div>
		);
	}

	return (
		<div style={{ marginBottom: 12 }}>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					gap: 8,
					marginBottom: 4,
				}}
			>
				{label}
				{props.extra}
			</div>
			{props.children}
			{hint ? <div style={{ marginTop: 4 }}>{hint}</div> : null}
		</div>
	);
}

/** 开关行：标签 + 说明 + 右侧开关，避免每个开关自己拼一行 */
export function SwitchRow(props: {
	label: ReactNode;
	checked: boolean;
	disabled?: boolean;
	hint?: ReactNode;
	onChange: (checked: boolean) => void;
}) {
	return (
		<SettingRow variant="inline" label={props.label} hint={props.hint}>
			<Switch
				size="small"
				checked={props.checked}
				disabled={props.disabled}
				// 开关自身没有可见文案，用标签兜住无障碍名（e2e 也按名称定位）
				aria-label={typeof props.label === "string" ? props.label : undefined}
				onChange={props.onChange}
			/>
		</SettingRow>
	);
}

/** 空态：画布未选中 / 规则为空时给出下一步动作，而不是一句灰字 */
export function InspectorEmpty(props: {
	description: ReactNode;
	hint?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<Empty
			image={Empty.PRESENTED_IMAGE_SIMPLE}
			styles={{ image: { height: 48 } }}
			description={
				<Typography.Text style={{ fontSize: 12 }}>
					{props.description}
				</Typography.Text>
			}
		>
			{props.hint ? (
				<div style={{ marginBottom: 12 }}>
					<Typography.Text type="secondary" style={{ fontSize: 12 }}>
						{props.hint}
					</Typography.Text>
				</div>
			) : null}
			{props.children}
		</Empty>
	);
}

export interface InspectorSectionItem {
	key: string;
	title: ReactNode;
	/** 标题右侧摘要（未设置 / 数量 等只读信息） */
	summary?: ReactNode;
	/** 缺省展开；显式 false 时收起 */
	defaultOpen?: boolean;
	children: ReactNode;
}

/**
 * 分组容器：字段属性与表单设置的分节外壳
 *
 * 默认全部展开（设计器既有约定：常用分组不该再多点一次），展开态不受控；
 * 分组本身不承载交互元素，右侧摘要只读。
 */
export function InspectorSections(props: {
	items: readonly InspectorSectionItem[];
	testId?: string;
}) {
	const { token } = theme.useToken();
	const items: CollapseProps["items"] = props.items.map((item) => ({
		key: item.key,
		label: (
			<span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
				<Typography.Text strong style={{ fontSize: 13 }}>
					{item.title}
				</Typography.Text>
				{item.summary ? (
					<Typography.Text
						style={{ fontSize: 12, color: token.colorTextTertiary }}
					>
						{item.summary}
					</Typography.Text>
				) : null}
			</span>
		),
		children: item.children,
	}));

	return (
		<Collapse
			data-testid={props.testId}
			size="small"
			ghost
			expandIconPlacement="end"
			defaultActiveKey={props.items
				.filter((item) => item.defaultOpen !== false)
				.map((item) => item.key)}
			items={items}
			styles={{
				// 折叠头加浅底色带（与展开后的内容区分），分节之间留呼吸位
				header: {
					marginTop: 8,
					paddingInline: 8,
					paddingBlock: 6,
					background: token.colorFillQuaternary,
				},
				// 内容区左右不留内边距：控件与面板边缘对齐，宽度用满
				body: { paddingInline: 0, paddingBottom: 12 },
			}}
		/>
	);
}

/** 过滤掉按类型门控关闭的分节 */
export function compactSections(
	items: ReadonlyArray<InspectorSectionItem | false | undefined | null>,
): InspectorSectionItem[] {
	return items.filter((item): item is InspectorSectionItem => Boolean(item));
}
