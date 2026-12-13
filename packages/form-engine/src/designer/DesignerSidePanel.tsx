/**
 * 右栏：字段属性 / 表单设置 / 联动规则 / AI 助手
 *
 * 四个入口统一为侧栏 Tabs，编辑过程不打断画布上下文；
 * Tab 键受控于设计器（选中字段时切到「字段」，加入对话时切到「AI」）。
 *
 * 布局：侧栏固定满高，Tabs 内容区撑满剩余高度；普通面板内部滚动，
 * AI 面板由对话自身滚动（消息区滚动、输入区常驻底部）。
 */
import { Button, Space, Tabs, Tag, Typography, theme } from "antd";
import type { ReactNode } from "react";
import type { FieldEntry } from "../schema/field-tree";
import type { FormField, FormSchema } from "../schema/form.types";
import type { LintIssue } from "../schema/lint";
import { FormSettingsPanel } from "./FormSettingsPanel";
import { InspectorEmpty } from "./inspector/InspectorLayout";
import { PropertyPanel } from "./PropertyPanel";
import { RulesPanel } from "./RulesPanel";

/** AI 入口的装饰性品牌渐变（亮/暗两套主题下均可辨识，故不随主题令牌切换） */
const AI_GRADIENT = "linear-gradient(90deg, #8b5cf6 0%, #3b82f6 100%)";

export interface DesignerSidePanelProps {
	schema: FormSchema;
	selectedField: FormField | null;
	/** 多选数量（>1 时字段页给出批量入口） */
	selectedCount?: number;
	/** 多选字段（标签列表用于展示，路径供后续批量操作） */
	selectedFields?: ReadonlyArray<{ path: string; label: string }>;
	/** 全表单扁平字段：下拉展示 label · key、规则目标、关联字段 */
	fieldOptions: readonly FieldEntry[];
	/** 当前 Tab（受控） */
	activeKey: string;
	onActiveKeyChange: (key: string) => void;
	onPatchField: (patch: Partial<FormField>) => void;
	onRemoveField: () => void;
	onSchemaChange: (next: FormSchema) => void;
	/** 表单 lint 结果：规则页就地展示与规则相关的问题 */
	issues?: readonly LintIssue[];
	/** AI 对话面板；缺失时 Tab 置灰 */
	aiPanel?: ReactNode;
}

/** 普通属性面板：占满 Tab 内容区并在内部滚动 */
function ScrollPane({
	children,
	testId,
}: {
	children: ReactNode;
	testId: string;
}) {
	return (
		<div
			data-testid={testId}
			style={{
				height: "100%",
				overflowY: "auto",
				padding: "12px 16px 24px",
			}}
		>
			{children}
		</div>
	);
}

/** 多选态：列出字段并给出批量入口（批量修改走 AI 对话，不做逐项表单） */
function MultiSelectionHint(props: {
	count: number;
	fields: ReadonlyArray<{ path: string; label: string }>;
	aiEnabled: boolean;
	onSwitchToAi: () => void;
}) {
	return (
		<div>
			<Typography.Text type="secondary" style={{ fontSize: 12 }}>
				已选 {props.count} 个字段
			</Typography.Text>
			<div style={{ margin: "8px 0 12px" }}>
				<Space size={4} wrap>
					{props.fields.map((field) => (
						<Tag key={field.path} style={{ marginInlineEnd: 0 }}>
							{field.label}
						</Tag>
					))}
				</Space>
			</div>
			<Button block disabled={!props.aiEnabled} onClick={props.onSwitchToAi}>
				交给 AI 批量调整
			</Button>
			<Typography.Text
				type="secondary"
				style={{ fontSize: 12, display: "block", marginTop: 8 }}
			>
				按住 Ctrl/Cmd 重新点选可回到单字段编辑
			</Typography.Text>
		</div>
	);
}

export function DesignerSidePanel(props: DesignerSidePanelProps) {
	const { token } = theme.useToken();
	const selectedCount = props.selectedCount ?? (props.selectedField ? 1 : 0);

	return (
		<div
			data-testid="designer-side-panel"
			style={{
				height: "100%",
				minHeight: 0,
				display: "flex",
				flexDirection: "column",
				overflow: "hidden",
			}}
		>
			<Tabs
				size="small"
				activeKey={props.activeKey}
				onChange={props.onActiveKeyChange}
				style={{ height: "100%", minHeight: 0 }}
				styles={{
					root: {
						height: "100%",
						minHeight: 0,
						display: "flex",
						flexDirection: "column",
						overflow: "hidden",
					},
					// body 是内容容器：必须显式占满 body-holder 剩余高度，否则内部面板会被内容撑高
					body: {
						height: "100%",
						minHeight: 0,
						display: "flex",
						flexDirection: "column",
						overflow: "hidden",
					},
					// content 是每个 Tab 面板：占满 body，滚动交给各面板自己
					content: {
						height: "100%",
						minHeight: 0,
						flex: "1 1 auto",
						overflow: "hidden",
					},
				}}
				tabBarStyle={{
					marginBottom: 0,
					paddingInline: 12,
					background: token.colorBgContainer,
					borderBottom: `1px solid ${token.colorBorderSecondary}`,
					flexShrink: 0,
				}}
				items={[
					{
						key: "field",
						label: "字段",
						children: (
							<ScrollPane testId="designer-side-scroll-field">
								{selectedCount > 1 ? (
									<MultiSelectionHint
										count={selectedCount}
										fields={props.selectedFields ?? []}
										aiEnabled={Boolean(props.aiPanel)}
										onSwitchToAi={() => props.onActiveKeyChange("ai")}
									/>
								) : props.selectedField ? (
									<PropertyPanel
										field={props.selectedField}
										fieldOptions={props.fieldOptions}
										schema={props.schema}
										onPatch={props.onPatchField}
										onRemove={props.onRemoveField}
										onSchemaChange={props.onSchemaChange}
									/>
								) : (
									<InspectorEmpty
										description="在画布中选择字段以编辑属性"
										hint="点击卡片即可选中；选中后可改名称、宽度、校验与联动"
									/>
								)}
							</ScrollPane>
						),
					},
					{
						key: "settings",
						label: "设置",
						children: (
							<ScrollPane testId="designer-side-scroll-settings">
								<FormSettingsPanel
									schema={props.schema}
									fieldOptions={props.fieldOptions}
									onChange={props.onSchemaChange}
								/>
							</ScrollPane>
						),
					},
					{
						key: "rules",
						label: `规则 ${props.schema.rules?.length ?? 0}`,
						children: (
							<ScrollPane testId="designer-side-scroll-rules">
								<RulesPanel
									rules={props.schema.rules ?? []}
									fieldOptions={props.fieldOptions}
									issues={props.issues}
									onChange={(rules) =>
										props.onSchemaChange({ ...props.schema, rules })
									}
								/>
							</ScrollPane>
						),
					},
					{
						key: "ai",
						// 两侧留白扩大点击热区；渐变文字标记 AI 入口（装饰性品牌视觉），禁用时回落纯文本保留 antd 置灰
						label: props.aiPanel ? (
							<span
								style={{
									display: "inline-flex",
									alignItems: "center",
									paddingInline: 12,
									fontWeight: 500,
									backgroundImage: AI_GRADIENT,
									WebkitBackgroundClip: "text",
									backgroundClip: "text",
									color: "transparent",
									WebkitTextFillColor: "transparent",
								}}
							>
								AI
							</span>
						) : (
							"AI"
						),
						disabled: !props.aiPanel,
						children: (
							<div
								style={{
									height: "100%",
									minHeight: 0,
									display: "flex",
									flexDirection: "column",
								}}
							>
								{props.aiPanel}
							</div>
						),
					},
				]}
			/>
		</div>
	);
}
