/**
 * 设计器状态控制器：schema / 选中 / 设备 / 校验 / AI 对话与保存发布
 *
 * 把状态与操作从视图里抽出来，`FormDesigner` 只负责布局装配；本模块不渲染 JSX。
 * 草稿保存只拦结构错误，发布才拦全部阻断问题（与宿主服务端门禁同口径）。
 */

import { textOfMessage } from "@fsdx/ai-chat/react";
import { message } from "@fsdx/ui-spa/antd-static";
import {
	type Dispatch,
	type SetStateAction,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	type AuthoringSelection,
	applyFormOperations,
	extractFormPatch,
	type FormOperation,
} from "../ai";
import { flattenFields } from "../schema/field-tree";
import type { FieldType } from "../schema/form.constants";
import { parseFormSchema } from "../schema/form.schema";
import type { FormField, FormSchema } from "../schema/form.types";
import type { LayoutDevice } from "../schema/layout";
import {
	hasBlockingIssue,
	type LintIssue,
	lintFormSchema,
} from "../schema/lint";
import {
	type FormAiApplyMode,
	type FormAiChatConfig,
	useFormAiChat,
} from "./chat/use-form-ai-chat";
import {
	appendField,
	collectKeys,
	createDefaultField,
	locateField,
	removeFieldAtPath,
	updateFieldAtPath,
} from "./designer.utils";

/** 确认方式偏好（前端本地缓存，刷新页面后保持上次选择） */
const AI_APPLY_MODE_STORAGE_KEY = "form-ai-apply-mode";

function readStoredAiApplyMode(fallback: FormAiApplyMode): FormAiApplyMode {
	try {
		if (typeof window === "undefined") return fallback;
		const value = window.localStorage.getItem(AI_APPLY_MODE_STORAGE_KEY);
		return value === "auto" || value === "confirm" ? value : fallback;
	} catch {
		// 隐私模式等不可读场景回落到默认值
		return fallback;
	}
}

function writeStoredAiApplyMode(mode: FormAiApplyMode): void {
	try {
		if (typeof window === "undefined") return;
		window.localStorage.setItem(AI_APPLY_MODE_STORAGE_KEY, mode);
	} catch {
		// 不可写场景忽略：偏好不持久化不影响功能
	}
}

export interface DesignerControllerOptions {
	schema: FormSchema;
	/** 表单编码（lint 的跨表单引用校验需要） */
	formCode?: string;
	readOnly?: boolean;
	/** 保存回调（草稿）：只要求结构通过，lint 问题保留提示 */
	onSave: (schema: FormSchema) => Promise<void> | void;
	/** 发布回调；存在时保存按钮降级为「保存草稿」，发布成为主操作 */
	onPublish?: (schema: FormSchema) => Promise<void> | void;
	/** AI 对话配置：注入端点与会话存取，缺省时 AI Tab 置灰 */
	ai?: FormAiChatConfig;
	/** AI 补丁应用确认方式（默认人工确认） */
	aiApplyMode?: FormAiApplyMode;
	/** 窄屏：添加字段后收起组件库抽屉、加入对话后展开属性抽屉 */
	compact: boolean;
}

export interface DesignerController {
	schema: FormSchema;
	issues: LintIssue[];
	device: LayoutDevice;
	setDevice: (device: LayoutDevice) => void;
	mode: "edit" | "preview";
	setMode: (mode: "edit" | "preview") => void;
	selectedPaths: string[];
	selectedField: FormField | null;
	targetParent: string;
	activePanelKey: string;
	setActivePanelKey: (key: string) => void;
	keys: ReadonlySet<string>;
	/** 扁平字段清单：右栏下拉展示 label · key，并据此判断 key 重复 */
	fieldOptions: ReturnType<typeof flattenFields>;
	/** 多选字段（标签用于展示） */
	selectedFields: Array<{ path: string; label: string }>;
	schemaJson: string;
	chatSelection: AuthoringSelection[];
	setChatSelection: Dispatch<SetStateAction<AuthoringSelection[]>>;
	aiChat: ReturnType<typeof useFormAiChat>;
	/** AI 补丁应用确认方式（受控：候选卡片人工确认 / 自动应用） */
	aiApplyMode: FormAiApplyMode;
	setAiApplyMode: (mode: FormAiApplyMode) => void;
	jsonOpen: boolean;
	setJsonOpen: (open: boolean) => void;
	jsonCopied: boolean;
	setJsonCopied: (copied: boolean) => void;
	paletteOpen: boolean;
	setPaletteOpen: (open: boolean) => void;
	panelOpen: boolean;
	setPanelOpen: (open: boolean) => void;
	/** 提交 schema 变更并同步校验结果 */
	commit: (next: FormSchema) => void;
	handleAdd: (type: FieldType) => void;
	handleSelect: (path: string, additive: boolean) => void;
	addPathToChat: (path: string) => void;
	sendChat: (instruction: string) => void;
	applyPatch: (messageId: string, operations: FormOperation[]) => void;
	handlePatchField: (patch: Partial<FormField>) => void;
	/** 删除当前单选字段（属性面板入口） */
	removeSelectedField: () => void;
	/** 删除指定字段（画布悬浮操作条入口） */
	removeFieldAt: (path: string) => void;
	/** 把新增字段的目标容器设为某字段（选中容器） */
	selectAsContainer: (path: string) => void;
	handleSave: () => Promise<void>;
	handlePublish: () => Promise<void>;
}

export function useDesignerController(
	options: DesignerControllerOptions,
): DesignerController {
	const { compact, onSave, onPublish, formCode } = options;

	const [schema, setSchema] = useState<FormSchema>(options.schema);
	const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
	const [targetParent, setTargetParent] = useState("");
	const [activePanelKey, setActivePanelKey] = useState("field");
	const [chatSelection, setChatSelection] = useState<AuthoringSelection[]>([]);
	const [issues, setIssues] = useState<LintIssue[]>([]);
	const [device, setDevice] = useState<LayoutDevice>("desktop");
	const [mode, setMode] = useState<"edit" | "preview">("edit");
	const [jsonOpen, setJsonOpen] = useState(false);
	const [jsonCopied, setJsonCopied] = useState(false);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [panelOpen, setPanelOpen] = useState(false);
	const [aiApplyMode, setAiApplyModeState] = useState<FormAiApplyMode>(() =>
		readStoredAiApplyMode(options.aiApplyMode ?? "confirm"),
	);
	const aiApplyModeRef = useRef<FormAiApplyMode>(aiApplyMode);
	aiApplyModeRef.current = aiApplyMode;
	const setAiApplyMode = (mode: FormAiApplyMode) => {
		setAiApplyModeState(mode);
		writeStoredAiApplyMode(mode);
	};

	// 发送时按最新画布与选区组装请求体；ref 避免每轮对话重建闭包
	const schemaRef = useRef(schema);
	schemaRef.current = schema;
	const chatSelectionRef = useRef(chatSelection);
	chatSelectionRef.current = chatSelection;
	const aiChatRef = useRef<ReturnType<typeof useFormAiChat> | null>(null);
	const applyPatchRef = useRef<
		((messageId: string, operations: FormOperation[]) => void) | null
	>(null);

	const aiChat = useFormAiChat(
		options.ai
			? {
					...options.ai,
					onAssistantFinished: (message) => {
						// 自动确认：回复完成即解析补丁并应用；失败保持候选卡片供手动重试
						if (aiApplyModeRef.current !== "auto") return;
						if (aiChatRef.current?.messageMeta[message.id]?.status) return;
						const parsed = extractFormPatch(textOfMessage(message));
						if (!parsed.ok || parsed.operations.length === 0) return;
						applyPatchRef.current?.(message.id, parsed.operations);
					},
				}
			: undefined,
		() => ({
			schema: schemaRef.current,
			selection: chatSelectionRef.current.map((item) => item.path),
		}),
	);
	aiChatRef.current = aiChat;
	const selectedPath = selectedPaths.length === 1 ? selectedPaths[0] : null;

	const keys = useMemo(() => collectKeys(schema), [schema]);
	const fieldOptions = useMemo(() => flattenFields(schema.fields), [schema]);
	const selectedField = useMemo(
		() =>
			selectedPath ? (locateField(schema, selectedPath)?.field ?? null) : null,
		[schema, selectedPath],
	);
	const selectedFields = useMemo(
		() =>
			selectedPaths.flatMap((path) => {
				const located = locateField(schema, path);
				return located ? [{ path, label: located.field.label }] : [];
			}),
		[schema, selectedPaths],
	);
	const schemaJson = useMemo(() => JSON.stringify(schema, null, 2), [schema]);

	/** 本地校验：与保存门禁同源（结构 + 语义） */
	const runValidation = useCallback(
		(next: FormSchema): LintIssue[] => {
			const parsed = parseFormSchema(next);
			if (!parsed.ok) {
				return parsed.issues.map((issue) => ({
					path: issue.path,
					code: "schema",
					message: issue.message,
					severity: "error" as const,
				}));
			}
			return lintFormSchema(parsed.schema, { formCode });
		},
		[formCode],
	);

	const commit = useCallback(
		(next: FormSchema) => {
			setSchema(next);
			setIssues(runValidation(next));
		},
		[runValidation],
	);

	const handleAdd = (type: FieldType) => {
		const field = createDefaultField(type, keys);
		commit(appendField(schema, targetParent, field));
		const path = targetParent ? `${targetParent}/${field.key}` : field.key;
		setSelectedPaths([path]);
		setActivePanelKey("field");
		if (compact) setPaletteOpen(false);
	};

	const handleSave = useCallback(async () => {
		const found = runValidation(schema);
		setIssues(found);
		// 草稿只要求结构合法；语义 lint 留给发布门禁
		if (found.some((issue) => issue.code === "schema")) return;
		await onSave(schema);
	}, [onSave, runValidation, schema]);

	const handlePublish = useCallback(async () => {
		const found = runValidation(schema);
		setIssues(found);
		if (hasBlockingIssue(found)) return;
		await onPublish?.(schema);
	}, [onPublish, runValidation, schema]);

	// Ctrl/Cmd + S 保存（与宿主保存按钮同一门禁）
	useEffect(() => {
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				!(event.metaKey || event.ctrlKey) ||
				event.key.toLowerCase() !== "s"
			) {
				return;
			}
			event.preventDefault();
			void handleSave();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [handleSave]);

	/** 画布选择：普通点击单选，按住 Ctrl/Cmd/Shift 追加或取消 */
	const handleSelect = (path: string, additive: boolean) => {
		if (!path) {
			setSelectedPaths([]);
			setTargetParent("");
			return;
		}
		const next = additive
			? selectedPaths.includes(path)
				? selectedPaths.filter((item) => item !== path)
				: [...selectedPaths, path]
			: [path];
		setSelectedPaths(next);

		const located = locateField(schema, path);
		// 选中子表单/分组时，后续「添加字段」落到该容器内
		setTargetParent(
			located &&
				(located.field.type === "subform" || located.field.type === "group")
				? path
				: path.split("/").slice(0, -1).join("/"),
		);
		if (!additive) setActivePanelKey("field");
	};

	/** 把字段加入 AI 对话上下文：若该字段在多选集合内，则整组一起加入 */
	const addPathToChat = (path: string) => {
		const paths =
			selectedPaths.includes(path) && selectedPaths.length > 1
				? selectedPaths
				: [path];
		const refs = paths.flatMap((item) => {
			const located = locateField(schema, item);
			return located
				? [
						{
							path: item,
							key: located.field.key,
							label: located.field.label,
							type: located.field.type,
						},
					]
				: [];
		});
		setChatSelection((previous) => {
			const merged = new Map(previous.map((entry) => [entry.path, entry]));
			for (const ref of refs) merged.set(ref.path, ref);
			return [...merged.values()];
		});
		setActivePanelKey("ai");
		if (compact) setPanelOpen(true);
	};

	const sendChat = (instruction: string) => {
		aiChat.send(instruction);
		setChatSelection([]);
	};

	/** 应用候选补丁：结构校验 + lint 通过才写入画布 */
	const applyPatch = (messageId: string, operations: FormOperation[]) => {
		const applied = applyFormOperations(schema, operations);
		if (applied.errors.length > 0) {
			message.error(applied.errors[0]);
			return;
		}
		const parsed = parseFormSchema(applied.schema);
		if (!parsed.ok) {
			message.error(
				`应用后表单结构不合法：${parsed.issues[0]?.message ?? "未知问题"}`,
			);
			return;
		}
		const found = runValidation(parsed.schema);
		if (hasBlockingIssue(found)) {
			setIssues(found);
			message.error("应用后存在阻断校验问题，请调整指令后重试");
			return;
		}
		commit(parsed.schema);
		// 补丁可能删除/移动字段，清空选中避免悬浮操作条指向已失效路径
		setSelectedPaths([]);
		aiChat.markStatus(messageId, "applied");
		message.success("已应用到画布，保存后生效");
	};
	applyPatchRef.current = applyPatch;

	const handlePatchField = (patch: Partial<FormField>) => {
		if (!selectedPath) return;
		commit(updateFieldAtPath(schema, selectedPath, patch));
	};

	const removeSelectedField = () => {
		if (!selectedPath) return;
		commit(removeFieldAtPath(schema, selectedPath));
		setSelectedPaths([]);
		setTargetParent("");
	};

	const removeFieldAt = (path: string) => {
		commit(removeFieldAtPath(schema, path));
		setSelectedPaths((previous) => previous.filter((item) => item !== path));
	};

	const selectAsContainer = (path: string) => {
		setTargetParent(path);
		setSelectedPaths([path]);
	};

	return {
		schema,
		issues,
		device,
		setDevice,
		mode,
		setMode,
		selectedPaths,
		selectedField,
		targetParent,
		activePanelKey,
		setActivePanelKey,
		keys,
		fieldOptions,
		selectedFields,
		schemaJson,
		chatSelection,
		setChatSelection,
		aiChat,
		aiApplyMode,
		setAiApplyMode,
		jsonOpen,
		setJsonOpen,
		jsonCopied,
		setJsonCopied,
		paletteOpen,
		setPaletteOpen,
		panelOpen,
		setPanelOpen,
		commit,
		handleAdd,
		handleSelect,
		addPathToChat,
		sendChat,
		applyPatch,
		handlePatchField,
		removeSelectedField,
		removeFieldAt,
		selectAsContainer,
		handleSave,
		handlePublish,
	};
}
