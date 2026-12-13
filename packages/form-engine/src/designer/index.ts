/**
 * @fsdx/form-engine/designer —— 设计器（拖拽画布 + 属性面板 + AI 对话 + 打印模板编辑）
 *
 * 依赖 `@dnd-kit/*` 与 `@tanstack/ai-react`（仅本子路径使用）。视图层同样要求 SSR-safe：
 * 组件不在模块顶层访问 window，首屏逻辑不依赖 useLayoutEffect。
 */

export {
	type FormAiApplyMode,
	type FormAiChatConfig,
	type FormAiChatController,
	type FormAiSendContext,
	useFormAiChat,
} from "./chat/use-form-ai-chat";
export { DesignerAiPanel, type DesignerAiPanelProps } from "./DesignerAiPanel";
export { DesignerCanvas, type DesignerCanvasProps } from "./DesignerCanvas";
export {
	appendField,
	collectKeys,
	createDefaultField,
	duplicateFieldAtPath,
	fieldsAtPath,
	fieldTypeLabel,
	insertFieldAtPath,
	isContainerPath,
	locateField,
	moveFieldTo,
	moveFieldWithinParent,
	paletteGroups,
	removeFieldAtPath,
	replaceFieldAtPath,
	updateFieldAtPath,
} from "./designer.utils";
export { FieldPalette, type FieldPaletteProps } from "./FieldPalette";
export {
	createBlankFormSchema,
	FormDesigner,
	type FormDesignerProps,
} from "./FormDesigner";
export {
	buildTemplateContent,
	PrintTemplateEditor,
	type PrintTemplateEditorProps,
	readTemplateHtml,
} from "./PrintTemplateEditor";
export { PropertyPanel, type PropertyPanelProps } from "./PropertyPanel";
