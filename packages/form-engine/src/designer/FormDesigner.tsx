/**
 * 表单设计器总装：左组件库 / 中栅格画布 / 右属性面板 + 顶栏
 *
 * 状态与操作在 `use-designer-controller`，顶栏在 `DesignerHeader`，本文件只做布局装配。
 * 三端布局：顶栏设备切换只影响画布的 span 解析与预览宽度，不改 DSL；
 * 平板/手机宽度由字段的 spanTablet / spanMobile 覆盖（缺省规则见 schema/layout）。
 * 小屏（<992）左右面板收进抽屉，画布与设备切换保留。
 */

import { Button, Drawer, Grid, theme } from "antd";
import type { ReactNode } from "react";
import type { FormRendererContextValue } from "../antd/context";
import { FormSchemaRenderer } from "../antd/FormSchemaRenderer";
import { FIELD_TYPES } from "../schema/form.constants";
import type { FormSchema } from "../schema/form.types";
import type {
	FormAiApplyMode,
	FormAiChatConfig,
} from "./chat/use-form-ai-chat";
import { DesignerAiPanel } from "./DesignerAiPanel";
import { DesignerCanvas, FRAME_MAX_WIDTH, FRAME_WIDTH } from "./DesignerCanvas";
import { DesignerHeader } from "./DesignerHeader";
import { DesignerSidePanel } from "./DesignerSidePanel";
import {
	duplicateFieldAtPath,
	fieldTypeLabel,
	moveFieldWithinParent,
} from "./designer.utils";
import { FieldPalette } from "./FieldPalette";
import { useDesignerController } from "./use-designer-controller";

export interface FormDesignerProps {
	schema: FormSchema;
	/** 表单编码（lint 的跨表单引用校验需要） */
	formCode?: string;
	/** 已存在的表单编码（供 form 引用目标选择） */
	availableFormCodes?: readonly string[];
	/** 保存回调（草稿）：只要求结构通过，lint 问题保留提示 */
	onSave: (schema: FormSchema) => Promise<void> | void;
	/** 发布回调；存在时保存按钮降级为「保存草稿」，发布成为主操作 */
	onPublish?: (schema: FormSchema) => Promise<void> | void;
	readOnly?: boolean;
	/** AI 对话配置：注入端点与会话存取，缺省时 AI Tab 置灰 */
	ai?: FormAiChatConfig;
	/** AI 补丁应用确认方式（缺省人工确认） */
	aiApplyMode?: FormAiApplyMode;
	/** 外部自定义快捷指令（提示词）；缺省用 AI 面板内置三条 */
	aiPrompts?: readonly string[];
	saving?: boolean;
	publishing?: boolean;
	/** 保存按钮文案（缺省「保存」，有 onPublish 时宿主可传「保存草稿」） */
	saveLabel?: string;
	/** 顶栏主标题（缺省取 schema.title）；与 onRename 配合支持就地编辑 */
	title?: string;
	onRename?: (name: string) => Promise<void> | void;
	/** 标题左侧（如返回按钮） */
	headerLeading?: ReactNode;
	/** 标题右侧次要信息（版本 / 编码等） */
	headerSecondary?: ReactNode;
	/** 顶栏最右侧的宿主操作（同级入口 / 关闭窗口等） */
	headerActions?: ReactNode;
	/** 预览渲染上下文（引用源运行时等）；缺失时引用字段降级为只读文本 */
	previewContext?: Omit<FormRendererContextValue, "disabled">;
}

export function FormDesigner(props: FormDesignerProps) {
	const { token } = theme.useToken();
	const screens = Grid.useBreakpoint();
	const compact = screens.lg === false;

	const controller = useDesignerController({
		schema: props.schema,
		formCode: props.formCode,
		readOnly: props.readOnly,
		onSave: props.onSave,
		onPublish: props.onPublish,
		ai: props.ai,
		aiApplyMode: props.aiApplyMode,
		compact,
	});
	const { schema } = controller;

	const palette = (
		<FieldPalette
			onAdd={controller.handleAdd}
			targetLabel={controller.targetParent || "表单根级"}
			disabled={props.readOnly}
		/>
	);
	const aiPanel = props.ai?.canUse ? (
		<DesignerAiPanel
			controller={controller.aiChat}
			schema={schema}
			selection={controller.chatSelection}
			prompts={props.aiPrompts}
			applyMode={controller.aiApplyMode}
			onApplyModeChange={controller.setAiApplyMode}
			onRemoveSelection={(path) =>
				controller.setChatSelection((previous) =>
					previous.filter((item) => item.path !== path),
				)
			}
			onSend={controller.sendChat}
			onApply={controller.applyPatch}
			onDiscard={(messageId) =>
				controller.aiChat.markStatus(messageId, "discarded")
			}
		/>
	) : undefined;

	const sidePanel = (
		<DesignerSidePanel
			schema={schema}
			selectedField={controller.selectedField}
			selectedCount={controller.selectedPaths.length}
			selectedFields={controller.selectedFields}
			fieldOptions={controller.fieldOptions}
			activeKey={controller.activePanelKey}
			onActiveKeyChange={controller.setActivePanelKey}
			onPatchField={controller.handlePatchField}
			onRemoveField={controller.removeSelectedField}
			onSchemaChange={controller.commit}
			issues={controller.issues}
			aiPanel={aiPanel}
		/>
	);

	return (
		<div
			style={{
				height: "100%",
				minHeight: 0,
				display: "flex",
				flexDirection: "column",
				border: `1px solid ${token.colorBorderSecondary}`,
				background: token.colorBgContainer,
			}}
		>
			<DesignerHeader
				title={props.title ?? schema.title ?? "未命名表单"}
				readOnly={props.readOnly}
				saving={props.saving}
				publishing={props.publishing}
				saveLabel={props.saveLabel}
				hasPublish={Boolean(props.onPublish)}
				headerLeading={props.headerLeading}
				headerSecondary={props.headerSecondary}
				headerActions={props.headerActions}
				onRename={props.onRename}
				issues={controller.issues}
				device={controller.device}
				onDeviceChange={controller.setDevice}
				mode={controller.mode}
				onModeChange={controller.setMode}
				compact={compact}
				onOpenPalette={() => controller.setPaletteOpen(true)}
				onOpenPanel={() => controller.setPanelOpen(true)}
				onOpenJson={() => {
					controller.setJsonCopied(false);
					controller.setJsonOpen(true);
				}}
				onSave={() => void controller.handleSave()}
				onPublish={() => void controller.handlePublish()}
			/>

			{controller.mode === "preview" ? (
				<div
					style={{
						flex: 1,
						minHeight: 0,
						overflow: "auto",
						padding: 24,
						background: token.colorBgLayout,
					}}
				>
					<div
						data-device={controller.device}
						style={{
							width: FRAME_WIDTH[controller.device],
							maxWidth: FRAME_MAX_WIDTH[controller.device],
							margin: "0 auto",
							padding: 24,
							background: token.colorBgContainer,
							border: `1px solid ${token.colorBorderSecondary}`,
							boxShadow: token.boxShadowTertiary,
						}}
					>
						<FormSchemaRenderer
							schema={schema}
							previewDevice={controller.device}
							context={props.previewContext}
						/>
					</div>
				</div>
			) : (
				<div style={{ flex: 1, minHeight: 0, display: "flex" }}>
					{!compact && (
						<div
							style={{
								width: 240,
								flexShrink: 0,
								borderRight: `1px solid ${token.colorBorderSecondary}`,
								padding: 12,
								overflow: "auto",
							}}
						>
							{palette}
						</div>
					)}
					<div
						style={{
							flex: 1,
							minWidth: 0,
							minHeight: 0,
							position: "relative",
						}}
					>
						<DesignerCanvas
							schema={schema}
							device={controller.device}
							selectedPaths={controller.selectedPaths}
							readOnly={props.readOnly}
							onSelect={controller.handleSelect}
							onMove={(parentPath, from, to) =>
								controller.commit(
									moveFieldWithinParent(schema, parentPath, from, to),
								)
							}
							onDuplicate={(path) => {
								controller.commit(
									duplicateFieldAtPath(schema, path, controller.keys),
								);
							}}
							onRemove={controller.removeFieldAt}
							onAddChild={controller.selectAsContainer}
							onAddToChat={aiPanel ? controller.addPathToChat : undefined}
						/>
					</div>
					{!compact && (
						<div
							style={{
								width: 380,
								flexShrink: 0,
								borderLeft: `1px solid ${token.colorBorderSecondary}`,
								minHeight: 0,
							}}
						>
							{sidePanel}
						</div>
					)}
				</div>
			)}

			<Drawer
				open={controller.jsonOpen}
				onClose={() => controller.setJsonOpen(false)}
				size={640}
				title="表单原始数据（JSON）"
				extra={
					<Button
						size="small"
						onClick={() => {
							void navigator.clipboard.writeText(controller.schemaJson);
							controller.setJsonCopied(true);
						}}
					>
						{controller.jsonCopied ? "已复制" : "复制"}
					</Button>
				}
				styles={{ body: { padding: 16, overflow: "auto" } }}
			>
				<pre
					style={{
						margin: 0,
						fontSize: 12,
						lineHeight: 1.6,
						whiteSpace: "pre-wrap",
						wordBreak: "break-all",
					}}
				>
					{controller.schemaJson}
				</pre>
			</Drawer>

			<Drawer
				open={controller.paletteOpen}
				onClose={() => controller.setPaletteOpen(false)}
				placement="left"
				size={320}
				title="组件库"
				styles={{ body: { padding: 12 } }}
			>
				{palette}
			</Drawer>
			<Drawer
				open={controller.panelOpen}
				onClose={() => controller.setPanelOpen(false)}
				placement="right"
				size={400}
				title="字段与设置"
				styles={{ body: { padding: 0, height: "100%" } }}
			>
				{sidePanel}
			</Drawer>
		</div>
	);
}

/** 从空白 schema 起步（宿主新建表单时使用） */
export function createBlankFormSchema(title = "未命名表单"): FormSchema {
	return {
		version: 1,
		title,
		fields: [
			{ key: "title", type: "text", label: "标题", span: 24, required: true },
		],
	};
}

/** 字段类型清单（宿主给 AI 面板做提示时可选暴露） */
export const DESIGNER_FIELD_TYPES = FIELD_TYPES;

/** 字段类型中文名（宿主列表页展示用） */
export { fieldTypeLabel };
